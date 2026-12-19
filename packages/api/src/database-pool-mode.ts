/**
 * Applies the one change a deployment may make to a configured database address. `supabase-transaction` moves
 * it to the transaction port of the same Supabase shared pooler, so a suspended function holds no database
 * connection. The login, password, host and certificate check stay as configured. An unset mode changes
 * nothing; any other mode, host or port throws before anything connects.
 */
export function applyPoolMode(url: URL, poolMode: string | undefined): void {
  if (poolMode === undefined) return;
  if (poolMode !== "supabase-transaction") throw Error("invalid_database_pool_mode");
  if (!url.hostname.endsWith(".pooler.supabase.com") || !["", "5432", "6543"].includes(url.port))
    throw Error("invalid_transaction_pooler");
  url.port = "6543";
}
