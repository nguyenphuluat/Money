// Kiểm tra api.js: revs lưu kèm snapshot phải khôi phục đúng, không lẫn tài khoản.
import assert from 'node:assert/strict';

const store = new Map();
globalThis.localStorage = {
  getItem: function (k) { return store.has(k) ? store.get(k) : null; },
  setItem: function (k, v) { store.set(k, String(v)); },
  removeItem: function (k) { store.delete(k); }
};

const api = await import(new URL('../assets/api.js', import.meta.url).href);

let pass = 0;
function eq(actual, expected, label) {
  assert.deepEqual(actual, expected, label);
  pass += 1;
}

eq(api.getSyncInfo(), null, 'chưa có revs thì getSyncInfo trả null');
eq(store.has('sochitieu.sync'), false, 'chưa có revs thì không ghi localStorage');

eq(api.adoptSync({ app: 'APP1', revs: 'r-1', v: '12' }), true, 'adoptSync nhận snapshot có revs');
eq(api.getSyncInfo(), { app: 'APP1', revs: 'r-1', v: '12' }, 'adoptSync giữ đúng app/revs/v');
eq(JSON.parse(store.get('sochitieu.sync')).revs, 'r-1', 'adoptSync ghi revs xuống localStorage');
eq(api.currentVersion(), '12', 'adoptSync khôi phục luôn version');

eq(api.adoptSync({ app: 'APP1', revs: 'r-2' }), true, 'adoptSync không cần v');
eq(api.getSyncInfo(), { app: 'APP1', revs: 'r-2', v: '12' }, 'revs mới thay revs cũ, v giữ nguyên');

eq(api.adoptSync({ app: 'APP1' }), false, 'snapshot thiếu revs bị từ chối');
eq(api.getSyncInfo(), null, 'bị từ chối thì xoá revs để tải lại toàn bộ');
eq(store.has('sochitieu.sync'), false, 'bị từ chối thì xoá luôn localStorage');

eq(api.adoptSync(null), false, 'không có sync cũng từ chối');
eq(api.getSyncInfo(), null, 'từ chối xong vẫn sạch revs');

api.adoptSync({ app: 'APP1', revs: 'r-3', v: '13' });
eq(api.clearSync(), undefined, 'clearSync chạy được');
eq(api.getSyncInfo(), null, 'clearSync xoá revs trong bộ nhớ');

console.log('FRONTEND ĐỒNG BỘ: ' + pass + '/' + pass + ' PASS');