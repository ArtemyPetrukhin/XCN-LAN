package main

import "database/sql"

// A note may leave the device much later than it was written. Persist a
// private identity for each collection. Only rename carries an identity
// forward. Dropping and recreating the same title must create a new one.
func initCollectionKeys(t *sql.Tx) {
	run(t, `CREATE TABLE IF NOT EXISTS collection_keys(
  uid TEXT REFERENCES users(id) ON DELETE CASCADE, title TEXT NOT NULL,
  token TEXT NOT NULL, PRIMARY KEY(uid,title), UNIQUE(uid,token));
 CREATE TRIGGER IF NOT EXISTS sync_collection_keys AFTER UPDATE OF settings ON users
 WHEN json_extract(OLD.settings,'$.collections') IS NOT json_extract(NEW.settings,'$.collections')
 BEGIN
  DELETE FROM collection_keys WHERE uid=NEW.id AND title NOT IN
    (SELECT value FROM json_each(NEW.settings,'$.collections') WHERE type='text');
  INSERT OR IGNORE INTO collection_keys(uid,title,token)
    SELECT NEW.id,value,lower(hex(randomblob(16))) FROM json_each(NEW.settings,'$.collections')
    WHERE type='text' AND length(cast(value as blob)) BETWEEN 1 AND 200;
 END;
 INSERT OR IGNORE INTO collection_keys(uid,title,token)
   SELECT u.id,c.value,lower(hex(randomblob(16))) FROM users u,json_each(u.settings,'$.collections') c
   WHERE c.type='text' AND length(cast(c.value as blob)) BETWEEN 1 AND 200`)
}

func collectionKeys(t *sql.Tx, uid string) D {
	result := D{}
	for _, row := range rows(t, "SELECT title,token FROM collection_keys WHERE uid=?", uid) {
		result[row.s("title")] = row.s("token")
	}
	return result
}

func resolveDestination(t *sql.Tx, uid, room string, a D) string {
	raw, present := a["collectionKey"]
	if !present {
		return a.s("collection")
	}
	key, valid := raw.(string)
	need(room == uid, 403, "Подборки доступны только в «Избранном»")
	need(valid && len(key) == 32, 400, "Проверьте подборку")
	// A removal must not prevent delivery, especially after an offline
	// upload. Save the original note in “All” when the key has expired.
	return one(t, "SELECT title FROM collection_keys WHERE uid=? AND token=?", uid, key).s("title")
}
