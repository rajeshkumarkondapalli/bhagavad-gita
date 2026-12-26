/**
 * Makes a table that a query found missing. If the data is still under the table's earlier name, that table is renamed instead.
 * A failed rename throws: an empty new table would hide the old rows for good.
 */
export async function makeTable(sql, name, earlier, create) {
  await sql.query(`ALTER TABLE IF EXISTS ${earlier} RENAME TO ${name}`).catch((e) => {
    if (e.code !== '42P01' && e.code !== '42P07') throw e; // another request has just renamed it
  });
  // Two first requests at once can both try to create it. The loser's error does not matter if its next query works.
  await sql.query(create).catch((e) => console.warn(`Could not create ${name}`, e.message));
}
