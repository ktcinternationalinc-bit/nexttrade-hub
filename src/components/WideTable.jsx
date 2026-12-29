'use client';

import { useEffect, useRef, useState } from 'react';

// A table that may be wider than the window. Max, 29 Dec 2026: "i need a scroll bar to see the rest of screen and or increase the screen".
// One bar above the table and one below it, they move together. When everything fits there is no bar.
export default function WideTable({label,maxHeight,style,children}) {
  const top=useRef(null), line=useRef(null), box=useRef(null);
  const [wide,setWide]=useState(false);
  const follow=(from,to)=>{ if(from.current && to.current && Math.abs(from.current.scrollLeft-to.current.scrollLeft)>=1) to.current.scrollLeft=from.current.scrollLeft; };
  useEffect(()=>{
    const table=box.current;
    const measure=()=>{
      const more=table.scrollWidth-table.clientWidth;
      line.current.style.width=Math.max(0,more)+top.current.clientWidth+'px'; // both bars reach their end together
      setWide(more>1);
      follow(box,top);
    };
    measure();
    if(typeof ResizeObserver==='undefined') return;
    const watch=new ResizeObserver(measure);
    watch.observe(table);
    [...table.children].forEach(child=>watch.observe(child));
    return ()=>watch.disconnect();
  },[wide]);
  return <div className="clear-bars">
    <div ref={top} aria-hidden="true" hidden={!wide} onScroll={()=>follow(top,box)} style={{overflowX:'scroll',overflowY:'hidden'}}><div ref={line} style={{height:1}}/></div>
    <div ref={box} onScroll={()=>follow(box,top)} {...(wide ? {role:'region','aria-label':label,tabIndex:0} : {})} style={{overflowX:'auto',...(maxHeight ? {overflowY:'auto',maxHeight} : {}),...style}}>{children}</div>
  </div>;
}
