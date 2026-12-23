use std::collections::HashMap;
use std::mem::size_of;

use windows::core::{w, PCWSTR};
use windows::Wdk::Graphics::Direct3D::{
    D3DKMTCloseAdapter, D3DKMTOpenAdapterFromLuid, D3DKMTQueryAdapterInfo, D3DKMT_ADAPTER_PERFDATA,
    D3DKMT_CLOSEADAPTER, D3DKMT_OPENADAPTERFROMLUID, D3DKMT_QUERYADAPTERINFO, KMTQAITYPE_ADAPTERPERFDATA,
};
use windows::Win32::Foundation::{FILETIME, LUID};
use windows::Win32::Graphics::Dxgi::{CreateDXGIFactory1, IDXGIFactory1, DXGI_ADAPTER_FLAG_SOFTWARE};
use windows::Win32::System::Performance::*;
use windows::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
use windows::Win32::System::Threading::GetSystemTimes;

use crate::Snapshot;

struct Gpu {
    luid: LUID,
    vram: u64,
    /// How the performance counters spell this adapter.
    tag: String,
}

/// The graphics card with the most memory, which is the one games use on PCs that
/// also have integrated graphics.
fn main_gpu() -> Option<Gpu> {
    let factory: IDXGIFactory1 = unsafe { CreateDXGIFactory1() }.ok()?;
    (0..).map_while(|i| unsafe { factory.EnumAdapters1(i) }.ok())
        .filter_map(|a| unsafe { a.GetDesc1() }.ok())
        .filter(|d| d.Flags & DXGI_ADAPTER_FLAG_SOFTWARE.0 as u32 == 0)
        .max_by_key(|d| d.DedicatedVideoMemory)
        .map(|d| Gpu {
            luid: d.AdapterLuid,
            vram: d.DedicatedVideoMemory as u64,
            tag: format!("luid_0x{:08x}_0x{:08x}", d.AdapterLuid.HighPart, d.AdapterLuid.LowPart),
        })
}

struct Counters {
    query: PDH_HQUERY,
    engines: PDH_HCOUNTER,
    memory: PDH_HCOUNTER,
}

impl Counters {
    fn open() -> Option<Self> {
        let mut query = PDH_HQUERY::default();
        if unsafe { PdhOpenQueryW(PCWSTR::null(), 0, &mut query) } != 0 {
            return None;
        }
        let mut c = Counters { query, engines: Default::default(), memory: Default::default() };
        // The English names work on every Windows display language.
        let added = unsafe {
            PdhAddEnglishCounterW(query, w!(r"\GPU Engine(*)\Utilization Percentage"), 0, &mut c.engines) == 0
                && PdhAddEnglishCounterW(query, w!(r"\GPU Adapter Memory(*)\Dedicated Usage"), 0, &mut c.memory) == 0
        };
        if !added {
            return None;
        }
        // Loads are measured between two collections.
        unsafe { PdhCollectQueryData(query) };
        Some(c)
    }

    fn read(counter: PDH_HCOUNTER) -> Vec<(String, f64)> {
        let (mut bytes, mut count) = (0, 0);
        let status = unsafe { PdhGetFormattedCounterArrayW(counter, PDH_FMT_DOUBLE, &mut bytes, &mut count, None) };
        if status != PDH_MORE_DATA || bytes == 0 {
            return Vec::new();
        }
        // The items are followed by their names in the same buffer.
        let item = size_of::<PDH_FMT_COUNTERVALUE_ITEM_W>();
        let mut buffer = vec![PDH_FMT_COUNTERVALUE_ITEM_W::default(); (bytes as usize).div_ceil(item)];
        let status = unsafe {
            PdhGetFormattedCounterArrayW(counter, PDH_FMT_DOUBLE, &mut bytes, &mut count, Some(buffer.as_mut_ptr()))
        };
        if status != 0 {
            return Vec::new();
        }
        buffer.iter().take(count as usize)
            .filter(|i| i.FmtValue.CStatus == PDH_CSTATUS_VALID_DATA || i.FmtValue.CStatus == PDH_CSTATUS_NEW_DATA)
            .filter_map(|i| unsafe { Some((i.szName.to_string().ok()?.to_lowercase(), i.FmtValue.Anonymous.doubleValue)) })
            .collect()
    }
}

impl Drop for Counters {
    fn drop(&mut self) {
        unsafe { PdhCloseQuery(self.query) };
    }
}

/// Load of the busiest engine, the way Task Manager shows it. Names look like
/// `pid_1234_luid_0x00000000_0x0000d1a5_phys_0_eng_0_engtype_3d`, one per process.
fn gpu_load(values: &[(String, f64)], tag: &str) -> Option<f32> {
    let mut engines: HashMap<&str, f64> = HashMap::new();
    for (name, value) in values {
        if let Some(at) = name.find(tag) {
            *engines.entry(&name[at..]).or_default() += value;
        }
    }
    engines.into_values().reduce(f64::max).map(|v| v.clamp(0.0, 100.0) as f32)
}

fn gpu_temperature(luid: LUID) -> Option<f32> {
    let mut open = D3DKMT_OPENADAPTERFROMLUID { AdapterLuid: luid, ..Default::default() };
    unsafe { D3DKMTOpenAdapterFromLuid(&mut open) }.ok().ok()?;
    let mut data = D3DKMT_ADAPTER_PERFDATA::default();
    let mut query = D3DKMT_QUERYADAPTERINFO {
        hAdapter: open.hAdapter,
        Type: KMTQAITYPE_ADAPTERPERFDATA,
        pPrivateDriverData: &mut data as *mut _ as *mut _,
        PrivateDriverDataSize: size_of::<D3DKMT_ADAPTER_PERFDATA>() as u32,
    };
    let result = unsafe { D3DKMTQueryAdapterInfo(&mut query) };
    let _ = unsafe { D3DKMTCloseAdapter(&D3DKMT_CLOSEADAPTER { hAdapter: open.hAdapter }) };
    // Reported in tenths of a degree. Drivers without a sensor report zero.
    (result.is_ok() && data.Temperature > 0).then(|| data.Temperature as f32 / 10.0)
}

fn cpu_times() -> Option<(u64, u64)> {
    let (mut idle, mut kernel, mut user) = (FILETIME::default(), FILETIME::default(), FILETIME::default());
    unsafe { GetSystemTimes(Some(&mut idle), Some(&mut kernel), Some(&mut user)) }.ok()?;
    let ticks = |t: FILETIME| (t.dwHighDateTime as u64) << 32 | t.dwLowDateTime as u64;
    // Kernel time includes idle time.
    Some((ticks(idle), ticks(kernel) + ticks(user)))
}

pub struct System {
    cpu: Option<(u64, u64)>,
    gpu: Option<Gpu>,
    counters: Option<Counters>,
}

impl System {
    pub fn new() -> Self {
        Self { cpu: cpu_times(), gpu: main_gpu(), counters: Counters::open() }
    }

    pub fn sample(&mut self) -> Snapshot {
        let mut out = Snapshot::default();

        let now = cpu_times();
        if let (Some((idle0, all0)), Some((idle, all))) = (self.cpu, now) {
            if all > all0 {
                let busy = 1.0 - idle.saturating_sub(idle0) as f64 / (all - all0) as f64;
                out.cpu = Some((busy * 100.0).clamp(0.0, 100.0) as f32);
            }
        }
        self.cpu = now;

        let mut memory = MEMORYSTATUSEX { dwLength: size_of::<MEMORYSTATUSEX>() as u32, ..Default::default() };
        if unsafe { GlobalMemoryStatusEx(&mut memory) }.is_ok() {
            out.ram_total = Some(memory.ullTotalPhys);
            out.ram_used = Some(memory.ullTotalPhys - memory.ullAvailPhys);
        }

        if let Some(gpu) = &self.gpu {
            out.vram_total = Some(gpu.vram).filter(|&v| v > 0);
            out.gpu_temp_c = gpu_temperature(gpu.luid);
            if let Some(c) = &self.counters {
                if unsafe { PdhCollectQueryData(c.query) } == 0 {
                    out.gpu = gpu_load(&Counters::read(c.engines), &gpu.tag);
                    out.vram_used = Counters::read(c.memory).iter()
                        .find(|(name, _)| name.contains(&gpu.tag))
                        .map(|(_, v)| *v as u64);
                }
            }
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gpu_load_adds_processes_and_takes_the_busiest_engine() {
        let tag = "luid_0x00000000_0x0000d1a5";
        let v = |pid: u32, luid: &str, eng: &str, load: f64| (format!("pid_{pid}_{luid}_phys_0_{eng}"), load);
        let values = [
            v(1, tag, "eng_0_engtype_3d", 40.0),
            v(2, tag, "eng_0_engtype_3d", 25.0),
            v(1, tag, "eng_1_engtype_copy", 30.0),
            v(1, "luid_0x00000000_0x00001111", "eng_0_engtype_3d", 90.0),
        ];
        assert_eq!(gpu_load(&values, tag), Some(65.0));
        assert_eq!(gpu_load(&values, "luid_0x00000000_0x00002222"), None);
    }
}
