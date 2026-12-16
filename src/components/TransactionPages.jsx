'use client';
import React, { useState, useRef } from 'react';
import {pageWindow} from '../lib/transaction-display';

export function useTransactionPages(filters) {
  const key=JSON.stringify(filters);
  const [choice,setChoice]=useState(null);
  const box=useRef(null);
  return function pages(count) {
  const win=pageWindow(count,choice?.key===key ? choice.page : 1);
  function go(page) {
    setChoice({key,page});
    if (box.current) box.current.scrollTop=0;
  }
  const button={border:'1px solid #94a3b8',borderRadius:5,padding:'4px 10px',background:'#eef2ff',color:'#172554',fontWeight:700};
  const controls=count>0 && <nav className="tx-page-controls" aria-label="Transaction pages" style={{display:'flex',gap:8,flexWrap:'wrap',alignItems:'center',fontSize:13,margin:'8px 0',color:'#0f172a',background:'#f8fafc',padding:'6px 8px'}}>
    <strong aria-live="polite">{win.start+1}–{win.end} of {count}</strong>
    {win.last>1 && <>
      <button type="button" style={button} disabled={win.page===1} onClick={()=>go(win.page-1)}>Previous</button>
      <select className="nt-light" style={button} value={win.page} aria-label="Go to transaction page" onChange={e=>go(Number(e.target.value))}>
        {Array.from({length:win.last},(_,i)=><option key={i} value={i+1}>Page {i+1} of {win.last}</option>)}
      </select>
      <button type="button" style={button} disabled={win.page===win.last} onClick={()=>go(win.page+1)}>Next</button>
      <span>100 per page</span>
    </>}
  </nav>;
  return {...win,controls,box};
  };
}
