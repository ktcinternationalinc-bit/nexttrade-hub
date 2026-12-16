// An incomplete overlap search must stop the import before transaction writes.
export async function readOverlap(makeQuery) {
  var rows = [], seen = new Set(), expected = null;
  do {
    var r = await makeQuery().order('id', { ascending: true }).range(rows.length, rows.length + 499);
    if (r.error || !Array.isArray(r.data) || !Number.isInteger(r.count) || r.count < 0 ||
        (expected !== null && expected !== r.count)) throw new Error('Incomplete duplicate search');
    expected = r.count;
    r.data.forEach(function (row) {
      if (!row.id || seen.has(row.id)) throw new Error('Duplicate search changed during paging');
      seen.add(row.id);
      rows.push(row);
    });
    if (rows.length > expected || (!r.data.length && rows.length < expected)) throw new Error('Missing overlap page');
  } while (rows.length < expected);
  return rows;
}
