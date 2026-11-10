import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

/** Query-local ordering only. Client identity/mutation coordination stays in ClientRequests. */
export function usePagedRequests<T>(
  fetchPage: (cursor: string | null) => Promise<T>,
  replace: (page: T) => void,
  append: (page: T) => void,
  onError: (error: unknown) => void,
  clearError: () => void
) {
  const scope = useMemo(() => ({ active: true, version: 0, loading: false, more: false }), [fetchPage]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  useEffect(() => {
    scope.active = true;
    return () => { scope.active = false; scope.version++; scope.loading = scope.more = false; };
  }, [scope]);

  const invalidate = useCallback(() => {
    scope.version++;
    scope.loading = scope.more = false;
    setLoading(false);
    setLoadingMore(false);
  }, [scope]);

  const run = useCallback(async (cursor: string | null) => {
    const more = cursor !== null;
    if (!scope.active || scope.loading || (more && scope.more)) return;
    if (!more) {
      scope.version++;
      scope.more = false;
      scope.loading = true;
      setLoadingMore(false);
      setLoading(true);
    } else { scope.more = true; setLoadingMore(true); }
    const version = scope.version;
    const current = () => scope.active && version === scope.version;
    clearError();
    try {
      const data = await fetchPage(cursor);
      if (current()) (more ? append : replace)(data);
    } catch (error) {
      if (current()) onError(error);
    } finally {
      // A superseded page cannot release the current query's in-flight slot.
      if (current()) {
        if (more) { scope.more = false; setLoadingMore(false); }
        else { scope.loading = false; setLoading(false); }
      }
    }
  }, [scope, fetchPage, append, replace, onError, clearError]);
  const load = useCallback(() => run(null), [run]);
  const loadMore = useCallback((cursor: string | null) => cursor ? run(cursor) : Promise.resolve(), [run]);
  const revalidate = useCallback(() => { invalidate(); void run(null); }, [invalidate, run]);
  return { load, loadMore, loading, loadingMore, invalidate, revalidate };
}

/** A committed business write invalidates the current query, not the query that started it. */
export function useSubmitOnce(query: unknown, onCommitted: () => void) {
  const pending = useRef(new Set<string>());
  const scope = useMemo(() => ({ active: true, version: 0 }), [query]);
  const lifetime = useRef({ active: false, version: 0 });
  const currentView = useRef({ scope, onCommitted });
  useLayoutEffect(() => { currentView.current = { scope, onCommitted }; }, [scope, onCommitted]);
  useLayoutEffect(() => {
    lifetime.current.active = true;
    return () => { lifetime.current.active = false; lifetime.current.version++; };
  }, []);
  useEffect(() => {
    scope.active = true;
    return () => { scope.active = false; scope.version++; };
  }, [scope]);
  // work returns false for a canceled confirmation, true only after a successful write.
  return useCallback(async (key: string, work: () => Promise<boolean>, success: (() => void) | undefined, error: (err: unknown) => void) => {
    if (!scope.active || !lifetime.current.active || pending.current.has(key)) return;
    pending.current.add(key);
    const version = scope.version;
    const mountVersion = lifetime.current.version;
    const mounted = () => lifetime.current.active && lifetime.current.version === mountVersion;
    const sameView = () => mounted() && currentView.current.scope === scope && scope.active && scope.version === version;
    try {
      const committed = await work();
      if (committed && mounted()) {
        currentView.current.onCommitted();
        if (sameView()) success?.();
      }
    } catch (err) {
      if (sameView()) error(err);
    } finally { pending.current.delete(key); }
  }, [scope]);
}
