/**
 * In-memory stand-in for the handful of Firestore functions the app uses.
 * Enabled with DEMO_MODE=true so the whole app can run with synthetic data
 * and no Firebase project, credentials, or network access.
 */

const FIELD_DELETE = Symbol("demo-delete-field");

type Doc = Record<string, any>;
const collections = new Map<string, Map<string, Doc>>();

function col(name: string): Map<string, Doc> {
  let c = collections.get(name);
  if (!c) {
    c = new Map();
    collections.set(name, c);
  }
  return c;
}

const clone = <T>(v: T): T => structuredClone(v);

export const demoCollection = (_db: unknown, name: string) => ({ __col: name }) as any;
export const demoDoc = (_db: unknown, name: string, id: string) => ({ __col: name, id }) as any;
export const demoDeleteField = () => FIELD_DELETE as any;

function snapshot(id: string, data: Doc | undefined) {
  return { id, exists: () => data !== undefined, data: () => (data ? clone(data) : undefined) };
}

export async function demoGetDoc(ref: any): Promise<any> {
  return snapshot(ref.id, col(ref.__col).get(ref.id));
}

export async function demoGetDocs(ref: any): Promise<any> {
  const docs = Array.from(col(ref.__col).entries()).map(([id, data]) => snapshot(id, data));
  return { docs, size: docs.length, empty: docs.length === 0, forEach: (cb: (d: any) => void) => docs.forEach(cb) };
}

export async function demoSetDoc(ref: any, data: Doc): Promise<void> {
  col(ref.__col).set(ref.id, clone(data));
}

export async function demoUpdateDoc(ref: any, updates: Doc): Promise<void> {
  const current = col(ref.__col).get(ref.id);
  if (!current) throw new Error(`No document to update: ${ref.__col}/${ref.id}`);
  const next = { ...current };
  for (const [key, value] of Object.entries(updates)) {
    if (value === FIELD_DELETE) delete next[key];
    else next[key] = clone(value);
  }
  col(ref.__col).set(ref.id, next);
}

export async function demoDeleteDoc(ref: any): Promise<void> {
  col(ref.__col).delete(ref.id);
}
