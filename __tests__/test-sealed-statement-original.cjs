// Offline synthetic bytes only. Exercise the same WebCrypto API the browser uses,
// and independently verify wire compatibility using Node's conventional cipher API.
const assert = require('node:assert/strict');
const { createHash, createDecipheriv, pbkdf2Sync, randomBytes, webcrypto } = require('node:crypto');
require('sucrase/register');
const { sealStatementOriginal, openStatementOriginal, MAX_ORIGINAL_BYTES, MIN_PASSPHRASE_LENGTH } =
  require('../src/lib/sealed-statement-original');

function syntheticPdf() {
  const stream = 'BT /F1 12 Tf 40 700 Td (Synthetic private reference) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 4 0 R >> >> /MediaBox [0 0 612 792] /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream',
    '<< /Author (Synthetic private metadata) >>'
  ];
  let pdf = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  const offsets = [];
  objects.forEach((obj, n) => { offsets.push(pdf.length); pdf += (n + 1) + ' 0 obj\n' + obj + '\nendobj\n'; });
  const xref = pdf.length;
  pdf += 'xref\n0 7\n0000000000 65535 f \n' + offsets.map(pos => String(pos).padStart(10, '0') + ' 00000 n \n').join('');
  return Buffer.from(pdf + 'trailer\n<< /Size 7 /Root 1 0 R /Info 6 0 R >>\nstartxref\n' + xref + '\n%%EOF\n', 'latin1');
}

async function run() {
  const context = { company: 'nextrade', accountId: '10000000-0000-4000-8000-000000000137', month: '2025-01', statementVersion: 0 };
  const phrase = randomBytes(32).toString('base64url'), source = syntheticPdf();
  const file = new File([source], 'synthetic-private-filename.pdf', { type: 'application/pdf' });
  const digest = bytes => createHash('sha256').update(bytes).digest('hex');
  await assert.rejects(sealStatementOriginal(file, phrase, context), /secure browser/);
  global.window = { isSecureContext: true, crypto: webcrypto };
  const envelope = await sealStatementOriginal(file, phrase, context);
  const packet = Buffer.from(envelope, 'base64');
  assert.equal(packet.toString('base64'), envelope);
  assert.equal(packet.subarray(0, 4).toString('ascii'), 'MSTO');
  assert.equal(packet[4], 1);
  assert.equal(packet.length, source.length + 49);
  assert(!envelope.includes(phrase) && !envelope.includes(file.name));
  for (const marker of ['%PDF-', 'Synthetic private metadata', file.name, phrase]) assert.equal(packet.indexOf(marker), -1);
  const opened = await openStatementOriginal(envelope, phrase, context);
  assert(opened instanceof Uint8Array);
  assert.equal(digest(opened), digest(source));
  assert.deepEqual(Buffer.from(opened), source);
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), source);

  const key = pbkdf2Sync(phrase, packet.subarray(5, 21), 600000, 32, 'sha256');
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, packet.subarray(21, 33));
    decipher.setAAD(Buffer.from(JSON.stringify(['MSTO',1,context.company,context.accountId,context.month,0])));
    decipher.setAuthTag(packet.subarray(-16));
    const verified = Buffer.concat([decipher.update(packet.subarray(33, -16)), decipher.final()]);
    assert.equal(digest(verified), digest(source));
    verified.fill(0);
  } finally { key.fill(0); }
  const second = Buffer.from(await sealStatementOriginal(file, phrase, context), 'base64');
  assert.notDeepEqual(packet.subarray(5, 21), second.subarray(5, 21));
  assert.notDeepEqual(packet.subarray(21, 33), second.subarray(21, 33));
  assert.notDeepEqual(packet.subarray(33), second.subarray(33));
  for (const change of [{company:'rtm'},{accountId:'20000000-0000-4000-8000-000000000137'},{month:'2025-02'},{statementVersion:1}]) {
    await assert.rejects(openStatementOriginal(envelope, phrase, {...context,...change}), /could not be unlocked/);
  }
  await assert.rejects(openStatementOriginal(envelope, randomBytes(32).toString('hex'), context), /could not be unlocked/);
  for (const offset of [0,4,5,21,33,packet.length-1]) {
    const changed=Buffer.from(packet);changed[offset]^=1;
    await assert.rejects(openStatementOriginal(changed.toString('base64'),phrase,context), /could not be unlocked/);
  }
  for (const invalid of [packet.subarray(0,-1).toString('base64'), envelope+' ', 'MSTO', ' '.repeat(72)]) {
    await assert.rejects(openStatementOriginal(invalid,phrase,context), /could not be unlocked/);
  }
  const versioned = {...context,statementVersion:2};
  const final = await sealStatementOriginal(file, phrase, versioned);
  assert.deepEqual(Buffer.from(await openStatementOriginal(final,phrase,versioned)),source);
  await assert.rejects(openStatementOriginal(final,phrase,context), /could not be unlocked/);
  await assert.rejects(sealStatementOriginal(file, 'x'.repeat(MIN_PASSPHRASE_LENGTH-1), context), /unique unlock phrase/);
  await assert.rejects(sealStatementOriginal(new File(['ordinary text'],'synthetic.pdf',{type:'application/pdf'}),phrase,context), /Choose a PDF/);
  await assert.rejects(sealStatementOriginal(new Blob(['%PDF'],{type:'application/pdf'}),phrase,context), /Choose a PDF/);
  await assert.rejects(sealStatementOriginal({size:MAX_ORIGINAL_BYTES+1,type:'application/pdf',arrayBuffer:()=>assert.fail('oversize read')},phrase,context), /Choose a PDF/);
  const boundary = new Uint8Array(MAX_ORIGINAL_BYTES);boundary.set(Buffer.from('%PDF-'));boundary[boundary.length-1]=255;
  const largest = await sealStatementOriginal(new Blob([boundary],{type:'application/pdf'}), phrase, context);
  assert.equal(largest.length,4194372);
  assert.equal(digest(await openStatementOriginal(largest,phrase,context)),digest(boundary));
  await assert.rejects(openStatementOriginal(largest+'AAAA',phrase,context),/could not be unlocked/);
  opened.fill(0);
  console.log('PASS sealed original exact PDF SHA-256, independent wire decode, fresh salt and IV, company/account/month/version binding, wrong phrase and altered packet refusal, 3 MiB boundary and server/browser separation.');
}
run().catch(err=>{console.error(err);process.exitCode=1;});
