export const PAGE_SIZE = 100;
export function pageWindow(count, requested) {
  const last = Math.max(1, Math.ceil(count / PAGE_SIZE));
  const page = Math.min(last, Math.max(1, requested || 1));
  const start = (page - 1) * PAGE_SIZE;
  return { page, last, start, end: Math.min(start + PAGE_SIZE, count) };
}

// Send the column names once for the entire table. Old clients still request objects.
export function packRows(rows) {
  const columns = Object.keys(rows[0] || {});
  return { columns, values:rows.map(row=>columns.map(key=>row[key])) };
}
export function readRows(data) {
  if (!data?.ok || !data.packed) return data;
  const {packed, ...other} = data;
  return {...other, transactions:packed.values.map(values=>{
    const row = {};
    packed.columns.forEach((key,i)=>{ row[key]=values[i]; });
    return row;
  })};
}
