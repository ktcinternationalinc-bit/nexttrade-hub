'use client';
// The four figures of a shipping cost line, the same in the yellow box of My work and on the order page: what KTC expected, what was typed
// in the warehouse, what the company billed, and the difference. Side by side on a
// computer (xl, because the menu takes 220 pixels beside it), three small columns on anything narrower.
import React from 'react';
import { differenceTag, moneyText } from '../lib/shipping-cost-words';

export const YELLOW = '#facc15';
export const BOX = '#0a0a0a';
export const INK = '#fafafa';
export const SUB = '#d4d4d4';
export const RULE = '#404040';
const TONES = { large: '#f87171', middle: '#fbbf24', small: '#4ade80', typed: '#d4d4d4' };
export const GRID = 'grid grid-cols-3 xl:grid-cols-[minmax(0,1fr)_128px_128px_118px_138px_132px] gap-x-2 xl:gap-x-3 gap-y-1.5 items-center';

export function FigureHead() {
  return <div className={GRID.replace('grid grid-cols-3', 'hidden xl:grid') + ' px-3 py-1 text-xs'} style={{ color: SUB }}>
    <span /><span className="text-right">We expected</span><span className="text-right">Typed in warehouse</span><span className="text-right">Billed</span><span className="text-center">Difference</span><span />
  </div>;
}

function Figure({ label, bad, note, children }) {
  return <span className="block xl:text-right tabular-nums min-w-0 self-start xl:self-center" style={{ color: bad ? '#fca5a5' : INK }}>
    <span className="block xl:hidden text-xs" style={{ color: SUB }}>{label}</span>
    <span className="text-[15px] font-semibold" style={{ overflowWrap: 'anywhere' }}>{children}</span>
    {note && <span className="block text-xs" style={{ color: SUB }}>{note}</span>}
  </span>;
}

function parts(loads, key) {
  const list = loads.filter(l => l[key] !== null);
  if (loads.length < 2 || !list.length) return '';
  const plain = list.map(l => moneyText(l[key]).slice(1));
  return plain.length > 1 && plain.every(t => t === plain[0]) ? plain.length + ' × ' + plain[0] : plain.join(' + ');
}

// notes = the small parts under a sum (two orders on one bill): on the order page only
export function Figures({ line, notes }) {
  const tag = differenceTag(line);
  return <>
    <Figure label="We expected" note={notes && parts(line.loads, 'expectedCents')}>{moneyText(line.expectedCents)}</Figure>
    <Figure label="Typed" bad={line.typedWrong} note={notes && parts(line.loads, 'typedCents')}>{moneyText(line.typedCents)}</Figure>
    <Figure label="Billed" note={notes && line.bills.length > 1 ? line.bills.map(b => moneyText(b.cents).slice(1)).join(' + ') : ''}>
      {line.billedCents !== null ? moneyText(line.billedCents) : line.billedWords}
    </Figure>
    {tag ? <span className="col-span-3 xl:col-span-1 px-2 py-1 text-center text-sm font-extrabold tabular-nums" style={{ background: TONES[tag.tone], color: '#000000' }}>{tag.text}</span>
      : <span className="col-span-3 xl:col-span-1 hidden xl:block" />}
  </>;
}
