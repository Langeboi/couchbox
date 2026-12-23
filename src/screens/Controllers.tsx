import { useState } from 'react';
import {openConsole} from '../lib/console';
import type { AppState } from '../lib/types';
import { useLayer } from '../lib/useLayer';
import { sound } from '../lib/sound';
import { padBrand, padName } from '../lib/input';
import { Battery, ControllerGlyph, Hint, usePads } from '../components/common';

const BUTTON_NAMES = ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'View', 'Menu', 'LS', 'RS', '↑', '↓', '←', '→', 'Home', 'Pad'];

export function Controllers({ state, onClose }: { state: AppState; onClose(): void }) {
  const pads = usePads();
  const [result,setResult]=useState('');
  async function vibrate(trigger=false){
    const pads=Array.from(navigator.getGamepads()).filter(p=>p?.vibrationActuator);
    try{
      const status=await Promise.all(pads.map(p=>p!.vibrationActuator.playEffect(trigger?'trigger-rumble':'dual-rumble',{duration:350,strongMagnitude:.7,weakMagnitude:.4,leftTrigger:.65,rightTrigger:.65})));
      setResult(status.includes('complete')?'Rumble test finished':'Rumble unavailable');
    }catch{setResult('Rumble unavailable');}
  }
  useLayer((a) => { if(a==='library')void vibrate(true); if(a==='options')void vibrate(); if(a==='menu')openConsole(); if (a === 'back') { sound.back(); onClose(); } });

  const xpads = state.pads.filter((p) => p.connected);
  let xi = 0;

  return (
    <div className="overlay page">
      <h1 className="page-title">Controllers</h1>
      <p className="muted">Press buttons on any controller to test it. Hold <b>Back + Start</b> (View + Menu, or Share + Options) for 1.5 seconds in a game to quit back here.</p>
      <div className="pad-grid">
        {pads.length === 0 && <div className="pad-card empty-card">No controllers connected. Turn one on or plug it in.</div>}
        {pads.map((p, n) => {
          const brand = padBrand(p.id);
          const x = brand === 'xbox' ? xpads[xi++] : undefined;
          return (
            <div key={p.index} className={`pad-card brand-${brand}`}>
              <div className="pad-head">
                <ControllerGlyph brand={brand} size={56} />
                <div>
                  <div className="pad-name">{padName(p.id)}</div>
                  <div className="muted small">Player {n + 1}</div>
                </div>
                <span className="conn ok">● Connected</span>
              </div>
              <div className="pad-row">
                <span className="muted">Connection</span>
                <span>{x && x.battery !== 'unknown' ? (x.battery === 'wired' ? 'Wired (USB)' : 'Wireless') : 'Connected'}</span>
              </div>
              <div className="pad-row">
                <span className="muted">Battery</span>
                <span>{x && x.battery !== 'unknown' ? (x.battery === 'wired' ? 'Charging / wired' : <><Battery level={x.level} battery={x.battery} /> {x.level}</>) : 'Not reported by this controller'}</span>
              </div>
              <div className="pad-buttons">
                {p.buttons.slice(0, 18).map((b, i) => <span key={i} className={`pbtn ${b ? 'on' : ''}`}>{BUTTON_NAMES[i] || i}</span>)}
              </div>
              <div className="sticks">
                {[0, 2].map((ax) => (
                  <div key={ax} className="stick">
                    <span className="stick-dot" style={{ transform: `translate(${(p.axes[ax] || 0) * 22}px, ${(p.axes[ax + 1] || 0) * 22}px)` }} />
                  </div>
                ))}
              </div>
              <div className="muted tiny">{p.id}</div>
            </div>
          );
        })}
      </div>
      <footer className="hints"><Hint btn="x" label="Test vibration" press={()=>vibrate()} /><Hint btn="y" label="Test triggers" press={()=>vibrate(true)} /><Hint btn="menu" label="Configure" press={()=>openConsole()} /><Hint btn="b" label="Back" /> {result}</footer>
    </div>
  );
}
