use std::ffi::c_void;
use std::mem::size_of;
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread::JoinHandle;

use windows::core::{GUID, PCWSTR, PWSTR};
use windows::Win32::Foundation::{ERROR_ACCESS_DENIED, ERROR_SUCCESS, WIN32_ERROR};
use windows::Win32::System::Diagnostics::Etw::*;
use windows::Win32::System::Performance::{QueryPerformanceCounter, QueryPerformanceFrequency};

use crate::frames::{FrameLog, FrameStats, Source};
use crate::FrameTiming;

const DXGI: GUID = GUID::from_u128(0xca11c036_0102_4a2d_a6ad_f03cfed5d3c9);
const D3D9: GUID = GUID::from_u128(0x783aca0a_790e_4d7f_8451_aa850511c6b9);
const DXGKRNL: GUID = GUID::from_u128(0x802ec45a_1e99_4b83_9920_87c98277ba9d);

const DXGI_PRESENT: u16 = 42;
const DXGI_PRESENT_MULTIPLANE: u16 = 55;
const D3D9_PRESENT: u16 = 1;
const KERNEL_PRESENT: u16 = 184;

/// Provider, keyword and the only events we want from it. Filtering by event ID
/// keeps the busy kernel provider from costing the game any frames.
const PROVIDERS: [(GUID, u64, &[u16]); 3] = [
    (DXGI, 0x2, &[DXGI_PRESENT, DXGI_PRESENT_MULTIPLANE]),
    (D3D9, 0x2, &[D3D9_PRESENT]),
    (DXGKRNL, 0x800_0000, &[KERNEL_PRESENT]),
];

const SESSION: &str = "CouchboxOverlay";
/// DXGI_PRESENT_TEST: the game asks whether it is visible, without drawing.
const PRESENT_TEST: u32 = 1;

struct Shared {
    game: Vec<u32>,
    log: FrameLog,
}

struct Context {
    shared: Mutex<Shared>,
    frequency: f64,
}

impl Context {
    fn lock(&self) -> MutexGuard<'_, Shared> {
        self.shared.lock().unwrap_or_else(|e| e.into_inner())
    }
}

pub struct Trace {
    session: CONTROLTRACE_HANDLE,
    consumer: PROCESSTRACE_HANDLE,
    context: Arc<Context>,
    thread: Option<JoinHandle<()>>,
}

/// EVENT_TRACE_PROPERTIES must be followed by room for the session name.
#[repr(C)]
struct Properties {
    head: EVENT_TRACE_PROPERTIES,
    name: [u16; 64],
}

fn properties() -> Properties {
    let mut p = Properties { head: EVENT_TRACE_PROPERTIES::default(), name: [0; 64] };
    p.head.Wnode.BufferSize = size_of::<Properties>() as u32;
    p.head.Wnode.Flags = WNODE_FLAG_TRACED_GUID;
    p.head.Wnode.ClientContext = 1; // timestamps from QueryPerformanceCounter
    p.head.LogFileMode = EVENT_TRACE_REAL_TIME_MODE;
    p.head.LoggerNameOffset = size_of::<EVENT_TRACE_PROPERTIES>() as u32;
    p
}

fn session_name() -> Vec<u16> {
    SESSION.encode_utf16().chain([0]).collect()
}

fn control(session: CONTROLTRACE_HANDLE, name: PCWSTR, code: EVENT_TRACE_CONTROL) {
    let mut p = properties();
    // A failure means the session is already gone, which is fine for stop and flush.
    let _ = unsafe { ControlTraceW(session, name, &mut p.head, code) };
}

fn check(result: WIN32_ERROR) -> Result<(), FrameTiming> {
    match result {
        ERROR_SUCCESS => Ok(()),
        ERROR_ACCESS_DENIED => Err(FrameTiming::NeedsPermission),
        e => Err(FrameTiming::Failed(e.to_hresult().message())),
    }
}

fn enable(session: CONTROLTRACE_HANDLE, provider: &GUID, keyword: u64, ids: &[u16]) -> WIN32_ERROR {
    // EVENT_FILTER_EVENT_ID: BOOLEAN FilterIn, UCHAR Reserved, USHORT Count, USHORT Events[].
    let mut filter = vec![1u16, ids.len() as u16];
    filter.extend_from_slice(ids);
    let mut descriptor = EVENT_FILTER_DESCRIPTOR {
        Ptr: filter.as_ptr() as u64,
        Size: (filter.len() * 2) as u32,
        Type: EVENT_FILTER_TYPE_EVENT_ID,
    };
    let parameters = ENABLE_TRACE_PARAMETERS {
        Version: ENABLE_TRACE_PARAMETERS_VERSION_2,
        EnableFilterDesc: &mut descriptor,
        FilterDescCount: 1,
        ..Default::default()
    };
    unsafe {
        EnableTraceEx2(session, provider, EVENT_CONTROL_CODE_ENABLE_PROVIDER.0,
            TRACE_LEVEL_INFORMATION as u8, keyword, 0, 0, Some(&parameters))
    }
}

impl Trace {
    pub fn start() -> Result<Self, FrameTiming> {
        let name = session_name();
        // Sessions outlive a crashed process, so clear a leftover one first.
        control(CONTROLTRACE_HANDLE::default(), PCWSTR(name.as_ptr()), EVENT_TRACE_CONTROL_STOP);

        let mut session = CONTROLTRACE_HANDLE::default();
        let mut p = properties();
        check(unsafe { StartTraceW(&mut session, PCWSTR(name.as_ptr()), &mut p.head) })?;

        let mut frequency = 0;
        // Documented never to fail on supported Windows versions.
        let _ = unsafe { QueryPerformanceFrequency(&mut frequency) };
        let context = Arc::new(Context {
            shared: Mutex::new(Shared { game: Vec::new(), log: FrameLog::default() }),
            frequency: frequency as f64,
        });
        // From here on, dropping `trace` stops the session on every error path.
        let mut trace = Trace { session, consumer: INVALID_CONSUMER, context, thread: None };
        for (provider, keyword, ids) in PROVIDERS {
            check(enable(session, &provider, keyword, ids))?;
        }

        let mut logfile = EVENT_TRACE_LOGFILEW {
            LoggerName: PWSTR(name.as_ptr() as *mut u16),
            Context: Arc::as_ptr(&trace.context) as *mut c_void,
            ..Default::default()
        };
        logfile.Anonymous1.ProcessTraceMode =
            PROCESS_TRACE_MODE_REAL_TIME | PROCESS_TRACE_MODE_EVENT_RECORD | PROCESS_TRACE_MODE_RAW_TIMESTAMP;
        logfile.Anonymous2.EventRecordCallback = Some(on_event);
        let consumer = unsafe { OpenTraceW(&mut logfile) };
        if consumer == INVALID_CONSUMER {
            let error = windows::core::Error::from_thread();
            return Err(if error.code() == ERROR_ACCESS_DENIED.to_hresult() {
                FrameTiming::NeedsPermission
            } else {
                FrameTiming::Failed(error.message())
            });
        }
        trace.consumer = consumer;
        // The thread holds its own reference, so the callback's pointer stays valid.
        let keep = trace.context.clone();
        trace.thread = Some(std::thread::spawn(move || {
            let _ = unsafe { ProcessTrace(&[consumer], None, None) };
            drop(keep);
        }));
        Ok(trace)
    }

    pub fn set_game(&self, pids: &[u32]) {
        let mut shared = self.context.lock();
        if shared.game != pids {
            shared.game = pids.to_vec();
            shared.log.clear();
        }
    }

    pub fn stats(&self) -> Option<FrameStats> {
        // Windows hands over events about once a second unless asked sooner.
        control(self.session, PCWSTR::null(), EVENT_TRACE_CONTROL_FLUSH);
        let mut now = 0;
        let _ = unsafe { QueryPerformanceCounter(&mut now) };
        self.context.lock().log.stats(now as f64 / self.context.frequency)
    }
}

const INVALID_CONSUMER: PROCESSTRACE_HANDLE = PROCESSTRACE_HANDLE { Value: u64::MAX };

impl Drop for Trace {
    fn drop(&mut self) {
        control(self.session, PCWSTR::null(), EVENT_TRACE_CONTROL_STOP);
        if self.consumer != INVALID_CONSUMER {
            let _ = unsafe { CloseTrace(self.consumer) };
        }
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

unsafe extern "system" fn on_event(record: *mut EVENT_RECORD) {
    let record = &*record;
    let context = &*(record.UserContext as *const Context);
    let header = &record.EventHeader;
    let id = header.EventDescriptor.Id;
    let source = match header.ProviderId {
        DXGI if id == DXGI_PRESENT || id == DXGI_PRESENT_MULTIPLANE => Source::Runtime,
        D3D9 if id == D3D9_PRESENT => Source::Runtime,
        DXGKRNL if id == KERNEL_PRESENT => Source::Kernel,
        _ => return,
    };
    let mut shared = context.lock();
    if !shared.game.contains(&header.ProcessId) {
        return;
    }
    let mut target = 0;
    if source == Source::Runtime && !record.UserData.is_null() {
        // Payload: swap chain pointer (sized for the game's bitness), then flags.
        let data = std::slice::from_raw_parts(record.UserData as *const u8, record.UserDataLength as usize);
        let pointer = if header.Flags as u32 & EVENT_HEADER_FLAG_32_BIT_HEADER != 0 { 4 } else { 8 };
        if data.len() >= pointer + 4 {
            let (chain, rest) = data.split_at(pointer);
            let mut bytes = [0; 8];
            bytes[..pointer].copy_from_slice(chain);
            target = u64::from_le_bytes(bytes);
            let flags = u32::from_le_bytes([rest[0], rest[1], rest[2], rest[3]]);
            if header.ProviderId == DXGI && flags & PRESENT_TEST != 0 {
                return;
            }
        }
    }
    let time = header.TimeStamp as f64 / context.frequency;
    shared.log.push(source, header.ProcessId, target, time);
}
