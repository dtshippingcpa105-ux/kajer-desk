let connection;
const lifetime = 60 * 60 * 1000;
const summary = ({ id, name, folder, updated, text, pages }) =>
  ({ id, name, folder, updated, text, count: pages.length });

function database() {
  connection ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('kajer-desk-scans', 2);
    let blocked = false;
    request.onblocked = () => { blocked = true; reject(new Error('Close older WorkNest tabs')); };
    request.onupgradeneeded = event => {
      const db = request.result;
      if (!event.oldVersion) {
        db.createObjectStore('documents', { keyPath: 'id' });
        db.createObjectStore('shares', { keyPath: 'id' });
      }
      const index = db.createObjectStore('catalog', { keyPath: 'id' });
      // Retain the original records. Migrate one at a time, in the upgrade transaction.
      request.transaction.objectStore('documents').openCursor().onsuccess = ({ target }) => {
        const cursor = target.result;
        if (cursor) { index.put(summary(cursor.value)); cursor.continue(); }
      };
      const shares = request.transaction.objectStore('shares');
      shares.createIndex('expiry', 'expires');
      shares.openCursor().onsuccess = ({ target }) => {
        const cursor = target.result;
        if (cursor) { cursor.update({ ...cursor.value, expires: Date.now() + lifetime }); cursor.continue(); }
      };
    };
    request.onsuccess = () => {
      const db = request.result;
      if (blocked) return db.close();
      db.onversionchange = () => { db.close(); connection = undefined; };
      db.onclose = () => { connection = undefined; };
      resolve(db);
    };
    request.onerror = () => reject(request.error);
  }).catch(error => { connection = undefined; throw error; });
  return connection;
}

async function transact(names, mode, operation) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(names, mode);
    try {
      const request = operation(name => tx.objectStore(name));
      tx.oncomplete = () => resolve(request?.result);
      tx.onabort = () => reject(tx.error);
    } catch (error) { tx.abort(); reject(error); }
  });
}

export const saveScan = record => transact(['documents', 'catalog'], 'readwrite', store => {
  store('documents').put(record);
  store('catalog').put(summary(record));
});
export const getScans = () => transact('catalog', 'readonly', store => store('catalog').getAll());
export const getScan = id => transact('documents', 'readonly', store => store('documents').get(id));
export const deleteScan = id => transact(['documents', 'catalog'], 'readwrite', store => {
  store('catalog').delete(id);
  store('documents').delete(id);
});
export const saveShare = record => transact('shares', 'readwrite', store =>
  store('shares').put({ ...record, expires: Date.now() + lifetime }));
export const getShare = async id => {
  const record = await transact('shares', 'readonly', store => store('shares').get(id));
  if (record?.expires > Date.now()) return record;
};
export const deleteShare = id => transact('shares', 'readwrite', store => store('shares').delete(id));
export const purgeShares = () => transact('shares', 'readwrite', store => {
  store('shares').index('expiry').openKeyCursor(IDBKeyRange.upperBound(Date.now())).onsuccess = ({ target }) => {
    const cursor = target.result;
    if (cursor) { store('shares').delete(cursor.primaryKey); cursor.continue(); }
  };
});
