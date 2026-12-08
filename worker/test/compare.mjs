import fs from 'node:fs';
const a = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const b = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));
function canon(v) {
  if (Array.isArray(v)) return v.map(canon);
  if (v && typeof v === 'object') {
    const out = {};
    for (const k of Object.keys(v).sort()) out[k] = canon(v[k]);
    return out;
  }
  return v;
}
let bad = 0;
for (const name of Object.keys(a.tabs)) {
  const x = JSON.stringify(canon(a.tabs[name]));
  const y = JSON.stringify(canon(b.tabs[name]));
  if (x !== y) { bad++; console.log('KHÁC: ' + name); 
    const ra = a.tabs[name], rb = b.tabs[name];
    for (let i = 0; i < Math.max(ra.length, rb.length); i++) {
      const c = JSON.stringify(canon(ra[i] || null)), d = JSON.stringify(canon(rb[i] || null));
      if (c !== d) { console.log('  dòng ' + i + '\n  A=' + c.slice(0,300) + '\n  B=' + d.slice(0,300)); break; }
    }
  }
}
console.log(bad ? bad + ' tab khác' : 'ROUND-TRIP GIỐNG HỆT');
