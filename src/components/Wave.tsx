/** A local, resolution-independent background for boot and games without art. */
export function Wave() {
  return <svg className="wave" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice" aria-hidden>
    <defs>
      <linearGradient id="depth" x1="0" x2="1" y1="0" y2="1">
        <stop stopColor="#0d1738"/><stop offset=".54" stopColor="#164e9b"/><stop offset="1" stopColor="#060d2a"/>
      </linearGradient>
      <linearGradient id="silk" x1="0" x2="1" y1="0" y2=".2">
        <stop stopColor="#3359a3"/><stop offset=".38" stopColor="#749cff"/><stop offset=".62" stopColor="#e9faff"/><stop offset=".82" stopColor="#65c8ff"/><stop offset="1" stopColor="#4763dc"/>
      </linearGradient>
      <linearGradient id="sea" x1="0" x2="0" y1="0" y2="1">
        <stop stopColor="#227ee3"/><stop offset="1" stopColor="#06081a"/>
      </linearGradient>
    </defs>
    <path d="M0 0H1600V900H0Z" fill="url(#depth)"/>
    <path d="M0 226C660 818 986 524 1600 191V900H0Z" fill="url(#sea)"/>
    <g stroke="url(#silk)" fill="none">
      {Array.from({ length: 88 }, (_, i) => <path key={i} opacity={.56 / (1 + i * .23)}
        d={`M-20 ${220 + 1.9*i}C660 ${835 + i*4} 986 ${524 - i*4} 1620 ${180 + i*4}`}/>)}
      {Array.from({ length: 55 }, (_, i) => <path key={i} opacity={.24 / (1 + i * .13)}
        d={`M-20 ${603 + 3*i}C740 ${164 - i*2} 1089 ${813 + i*2} 1620 ${90 + i*3}`}/>)}
    </g>
    {Array.from({ length: 115 }, (_, i) => <circle key={i} cx={(i*479)%1600} cy={((i*i+3)*79)%900} r={.5+(i%7)*.21} fill="white" opacity={.08+(i%11)*.043}/>)}
  </svg>;
}
