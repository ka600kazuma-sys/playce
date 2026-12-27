// プレビュー・テスト用の、メモリ上の Firestore もどき(このアプリが使う操作だけ)。再起動で消える。外部へは接続しない。
type Data = Record<string, unknown>;
type Filter = [string, string, unknown];

export function createMemDb(store: Map<string, Data> = new Map()) {
  let auto = 0;
  const newId = () => `mem${Date.now().toString(36)}${(++auto).toString(36)}`;
  const clone = <T>(v: T): T => (v === undefined ? v : structuredClone(v));
  const get = (d: Data | undefined, path: string) => path.split(".").reduce<unknown>((v, k) => (v as Data | undefined)?.[k], d);
  // FieldValue(increment / delete / serverTimestamp)を解釈する。
  const merge = (base: Data, patch: Data) => {
    const out: Data = { ...base };
    for (const [k, v] of Object.entries(patch)) {
      const kind = v && typeof v === "object" ? v.constructor.name : "";
      if (kind === "NumericIncrementTransform") out[k] = (Number(out[k]) || 0) + (v as { operand: number }).operand;
      else if (kind === "DeleteTransform") delete out[k];
      else if (kind === "ServerTimestampTransform") out[k] = Date.now();
      else if (v !== undefined) out[k] = clone(v);
    }
    return out;
  };
  const snap = (ref: DocRef) => { const v = clone(store.get(ref.path)); return { id: ref.id, ref, exists: v !== undefined, data: () => clone(v), get: (f: string) => get(v, f) }; };

  class Query {
    path: string; filters: Filter[]; order: [string, string][]; max: number;
    constructor(path: string, filters: Filter[] = [], order: [string, string][] = [], max = Infinity) { this.path = path; this.filters = filters; this.order = order; this.max = max; }
    where(f: string, op: string, v: unknown) { return new Query(this.path, [...this.filters, [f, op, v]], this.order, this.max); }
    orderBy(f: string, dir = "asc") { return new Query(this.path, this.filters, [...this.order, [f, dir]], this.max); }
    limit(n: number) { return new Query(this.path, this.filters, this.order, n); }
    select() { return this; }
    count() { return { get: async () => { const n = (await this.get()).size; return { data: () => ({ count: n }) }; } }; }
    async get() {
      const depth = this.path.split("/").length + 1;
      let docs = [...store.keys()].filter((k) => k.startsWith(`${this.path}/`) && k.split("/").length === depth).map((k) => snap(new DocRef(k)));
      for (const [f, op, v] of this.filters) docs = docs.filter((d) => {
        const x = d.get(f) as never;
        return op === "==" ? x === v : op === "in" ? (v as unknown[]).includes(x) : op === "<" ? x < (v as never) : op === ">" ? x > (v as never) : op === "<=" ? x <= (v as never) : op === ">=" ? x >= (v as never) : false;
      });
      for (const [f, dir] of [...this.order].reverse()) docs.sort((a, b) => { const x = a.get(f) as never, y = b.get(f) as never; return (x < y ? -1 : x > y ? 1 : 0) * (dir === "desc" ? -1 : 1); });
      docs = docs.slice(0, this.max);
      return { docs, size: docs.length, empty: docs.length === 0, forEach: (fn: (d: (typeof docs)[number]) => void) => docs.forEach(fn) };
    }
  }
  class Col extends Query {
    doc(id: string = newId()) { return new DocRef(`${this.path}/${id}`); }
    async add(d: Data) { const r = this.doc(); await r.set(d); return r; }
  }
  class DocRef {
    path: string; id: string;
    constructor(path: string) { this.path = path; this.id = path.slice(path.lastIndexOf("/") + 1); }
    collection(n: string) { return new Col(`${this.path}/${n}`); }
    async get() { return snap(this); }
    async set(d: Data, o?: { merge?: boolean }) { store.set(this.path, merge(o?.merge ? store.get(this.path) ?? {} : {}, d)); }
    async create(d: Data) { if (store.has(this.path)) throw Object.assign(new Error("already exists"), { code: 6 }); await this.set(d); }
    async update(d: Data) { const cur = store.get(this.path); if (!cur) throw Object.assign(new Error("not found"), { code: 5 }); store.set(this.path, merge(cur, d)); }
    async delete() { store.delete(this.path); }
  }
  type Write = () => Promise<void>;
  const writer = () => {
    const writes: Write[] = [];
    return {
      writes,
      set(r: DocRef, d: Data, o?: { merge?: boolean }) { writes.push(() => r.set(d, o)); return this; },
      create(r: DocRef, d: Data) { writes.push(() => r.create(d)); return this; },
      update(r: DocRef, d: Data) { writes.push(() => r.update(d)); return this; },
      delete(r: DocRef) { writes.push(() => r.delete()); return this; },
      async commit() { for (const w of writes) await w(); },
    };
  };
  let lock: Promise<unknown> = Promise.resolve(); // トランザクションは1件ずつ実行する
  return {
    collection: (n: string) => new Col(n),
    doc: (p: string) => new DocRef(p),
    batch: writer,
    getAll: async (...args: unknown[]) => args.filter((a): a is DocRef => a instanceof DocRef).map(snap),
    runTransaction<T>(fn: (tx: never) => Promise<T>): Promise<T> {
      const run = lock.then(async () => {
        const w = writer();
        const tx = Object.assign(w, { get: (x: DocRef | Query) => x.get(), getAll: (...refs: DocRef[]) => Promise.all(refs.map((r) => r.get())) });
        const result = await fn(tx as never);
        await w.commit();
        return result;
      });
      lock = run.catch(() => {});
      return run;
    },
    recursiveDelete: async (ref: DocRef) => { for (const k of [...store.keys()]) if (k === ref.path || k.startsWith(`${ref.path}/`)) store.delete(k); },
  };
}
