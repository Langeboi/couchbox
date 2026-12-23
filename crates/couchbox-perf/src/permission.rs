use windows::core::{w, HSTRING, PCWSTR, PWSTR};
use windows::Win32::Foundation::{CloseHandle, LocalFree, HANDLE, HLOCAL};
use windows::Win32::Security::Authorization::ConvertSidToStringSidW;
use windows::Win32::Security::{GetTokenInformation, TokenUser, TOKEN_QUERY, TOKEN_USER};
use windows::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};
use windows::Win32::UI::Shell::ShellExecuteW;
use windows::Win32::UI::WindowsAndMessaging::SW_HIDE;

/// The signed-in user. The elevated step may run as another account, so it has to be
/// told who to add.
pub fn user_sid() -> windows::core::Result<String> {
    unsafe {
        let mut token = HANDLE::default();
        OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token)?;
        // u64 storage keeps TOKEN_USER aligned. The size covers the largest SID.
        let mut buffer = [0u64; 32];
        let mut used = 0;
        let result = GetTokenInformation(token, TokenUser, Some(buffer.as_mut_ptr().cast()),
            std::mem::size_of_val(&buffer) as u32, &mut used);
        let _ = CloseHandle(token);
        result?;
        let user = &*(buffer.as_ptr() as *const TOKEN_USER);
        let mut text = PWSTR::null();
        ConvertSidToStringSidW(user.User.Sid, &mut text)?;
        let sid = text.to_string();
        LocalFree(Some(HLOCAL(text.0.cast())));
        Ok(sid?)
    }
}

/// Adds the user to Performance Log Users. The group is named by its fixed ID because
/// Windows translates the name. Without the explicit exit, PowerShell reports failure
/// when the user was already a member.
pub fn grant_script(sid: &str) -> String {
    format!(
        "try {{ Add-LocalGroupMember -SID S-1-5-32-559 -Member {sid} -ErrorAction Stop }} \
         catch [Microsoft.PowerShell.Commands.MemberExistsException] {{ }}; exit 0"
    )
}

/// Asks for the one-time permission with a Windows prompt. `Ok(false)` means the user
/// said no. The change takes effect the next time they sign in to Windows.
pub fn request_frame_timing() -> windows::core::Result<bool> {
    let arguments = HSTRING::from(format!(
        "-NoProfile -NonInteractive -WindowStyle Hidden -Command \"{}\"", grant_script(&user_sid()?)
    ));
    let result = unsafe {
        ShellExecuteW(None, w!("runas"), w!("powershell.exe"), &arguments, PCWSTR::null(), SW_HIDE)
    };
    // ShellExecute reports success as any value above 32.
    Ok(result.0 as usize > 32)
}
