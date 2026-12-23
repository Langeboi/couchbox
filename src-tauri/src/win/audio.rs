//! System volume and the default playback device. Only playback devices are read or changed.
use super::Com;
use crate::util::log;
use serde::Serialize;
use windows::core::{interface, IUnknown, IUnknown_Vtbl, GUID, HRESULT, PCWSTR, PWSTR};
use windows::Win32::Devices::FunctionDiscovery::PKEY_Device_FriendlyName;
use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
use windows::Win32::Media::Audio::*;
use windows::Win32::System::Com::StructuredStorage::PropVariantToStringAlloc;
use windows::Win32::System::Com::{CoCreateInstance, CoTaskMemFree, CLSCTX_ALL, STGM_READ};

/// Windows has no documented way to change the default device. This is the
/// interface its own sound settings use. Only the last method is called.
#[interface("f8679f50-850a-41cf-9c72-430f290290c8")]
unsafe trait IPolicyConfig: IUnknown {
    fn get_mix_format(&self) -> HRESULT;
    fn get_device_format(&self) -> HRESULT;
    fn reset_device_format(&self) -> HRESULT;
    fn set_device_format(&self) -> HRESULT;
    fn get_processing_period(&self) -> HRESULT;
    fn set_processing_period(&self) -> HRESULT;
    fn get_share_mode(&self) -> HRESULT;
    fn set_share_mode(&self) -> HRESULT;
    fn get_property_value(&self) -> HRESULT;
    fn set_property_value(&self) -> HRESULT;
    fn set_default_endpoint(&self, device: PCWSTR, role: ERole) -> HRESULT;
}
const POLICY_CONFIG: GUID = GUID::from_u128(0x870af99c_171d_4f9e_af0d_e63df40c2bc9);

#[derive(Debug, Serialize)]
pub struct AudioState {
    index: usize,
    names: Vec<String>,
    volume: i32,
    muted: bool,
}

/// Takes ownership of a string Windows allocated.
unsafe fn take(text: PWSTR) -> windows::core::Result<Vec<u16>> {
    let mut out = unsafe { text.as_wide() }.to_vec();
    out.push(0);
    unsafe { CoTaskMemFree(Some(text.0 as *const _)) };
    Ok(out)
}

fn run(action: &str) -> windows::core::Result<Option<AudioState>> {
    unsafe {
        let devices: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
        let list = devices.EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE)?;
        let mut current = devices.GetDefaultAudioEndpoint(eRender, eMultimedia)?;
        let selected = take(current.GetId()?)?;
        let (mut ids, mut names) = (Vec::new(), Vec::new());
        for i in 0..list.GetCount()? {
            let device = list.Item(i)?;
            ids.push(take(device.GetId()?)?);
            let name = device.OpenPropertyStore(STGM_READ).and_then(|p| p.GetValue(&PKEY_Device_FriendlyName)).and_then(|v| PropVariantToStringAlloc(&v));
            names.push(name.and_then(|n| take(n)).map(|n| super::text(&n)).unwrap_or_else(|_| format!("Output {}", i + 1)));
        }
        let Some(mut index) = ids.iter().position(|id| *id == selected) else { return Ok(None) };
        if action == "prev" || action == "next" {
            index = (index + if action == "next" { 1 } else { ids.len() - 1 }) % ids.len();
            let policy: IPolicyConfig = CoCreateInstance(&POLICY_CONFIG, None, CLSCTX_ALL)?;
            // Voice communications keep their own device.
            for role in [eConsole, eMultimedia] {
                policy.set_default_endpoint(PCWSTR(ids[index].as_ptr()), role).ok()?;
            }
            current = list.Item(index as u32)?;
        }
        let volume: IAudioEndpointVolume = current.Activate(CLSCTX_ALL, None)?;
        let level = volume.GetMasterVolumeLevelScalar()?;
        match action {
            "mute" => volume.SetMute(!volume.GetMute()?.as_bool(), std::ptr::null())?,
            "up" => volume.SetMasterVolumeLevelScalar((level + 0.05).min(1.0), std::ptr::null())?,
            "down" => volume.SetMasterVolumeLevelScalar((level - 0.05).max(0.0), std::ptr::null())?,
            _ => {}
        }
        let percent = (volume.GetMasterVolumeLevelScalar()? * 100.0).round() as i32;
        Ok(Some(AudioState { index, names, volume: percent, muted: volume.GetMute()?.as_bool() }))
    }
}

pub fn command(action: &str) -> Option<AudioState> {
    if !["get", "up", "down", "mute", "prev", "next"].contains(&action) {
        return None;
    }
    let _com = Com::start();
    run(action).unwrap_or_else(|e| {
        log(format!("[audio] {action}: {e}"));
        None
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows::core::Interface;

    #[test]
    fn volume_changes_are_visible_and_undone() {
        // Build machines often have no sound device.
        let Some(before) = command("get") else { return };
        let after = command("mute").unwrap();
        assert_ne!(after.muted, before.muted);
        assert_eq!(command("mute").unwrap().muted, before.muted);
        assert!(command("format c:").is_none());
    }

    #[test]
    fn the_policy_interface_exists_on_this_windows() {
        let _com = Com::start();
        let found: windows::core::Result<IPolicyConfig> = unsafe { CoCreateInstance(&POLICY_CONFIG, None, CLSCTX_ALL) };
        assert!(found.is_ok_and(|p| !p.as_raw().is_null()));
    }
}
