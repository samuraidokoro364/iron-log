import { openDB, DBSchema, IDBPDatabase } from 'idb';
import { BodyMetric, WorkoutEntry, BodyPart, DEFAULT_EXERCISES } from '../types';

import { food, meal, sleep, reviewImport, type Input, type Meal, type Food, type Sleep } from '../analysis/model.mjs';

interface IronLogDB extends DBSchema {
    sleep: { key: string; value: Sleep };
    meals: { key: string; value: Meal & { importHash?: string } };
    foods: { key: string; value: Food };
    bodyMetrics: {
        key: string;
        value: BodyMetric;
        indexes: { 'by-date': string };
    };
    workouts: {
        key: string;
        value: WorkoutEntry;
        indexes: { 'by-date': string };
    };
    exercises: {
        key: string;
        value: { bodyPart: string; exercises: string[] };
    };
}

let dbPromise: Promise<IDBPDatabase<IronLogDB>> | null = null;

function getDB() {
    if (!dbPromise) {
        dbPromise = openDB<IronLogDB>('iron-log', 2, {
            upgrade(db, oldVersion) {
                if (oldVersion < 1) {
                    const bodyStore = db.createObjectStore('bodyMetrics', { keyPath: 'id' });
                    bodyStore.createIndex('by-date', 'recordedAt');
                    const workoutStore = db.createObjectStore('workouts', { keyPath: 'id' });
                    workoutStore.createIndex('by-date', 'recordedAt');
                    db.createObjectStore('exercises', { keyPath: 'bodyPart' });
                }
                if (oldVersion < 2) {
                    for (const name of ['sleep', 'meals', 'foods'] as const) {
                        db.createObjectStore(name, { keyPath: 'id' });
                    }
                }
            },
            blocked() { window.dispatchEvent(new Event('iron-log-upgrade-blocked')); },
            blocking(_current, _next, event) {
                (event.target as IDBDatabase).close();
                dbPromise = null;
            },
            terminated() { dbPromise = null; },
        }).then(db => { window.dispatchEvent(new Event('iron-log-ready')); return db; }).catch(error => { dbPromise = null; throw error; });
    }
    return dbPromise;
}

function recordsChanged() {
    window.dispatchEvent(new Event('iron-record-saved'));
}

// === 体組成 ===

export async function addBodyMetric(metric: BodyMetric): Promise<void> {
    const db = await getDB();
    await db.put('bodyMetrics', metric);
    recordsChanged();
}

export async function getBodyMetrics(): Promise<BodyMetric[]> {
    const db = await getDB();
    const all = await db.getAllFromIndex('bodyMetrics', 'by-date');
    return all.reverse(); // 新しい順
}

export async function deleteBodyMetric(id: string): Promise<void> {
    const db = await getDB();
    await db.delete('bodyMetrics', id);
    recordsChanged();
}

// === 筋トレ ===

export async function addWorkout(entry: WorkoutEntry): Promise<void> {
    const db = await getDB();
    await db.put('workouts', entry);
    recordsChanged();
}

export async function getWorkouts(): Promise<WorkoutEntry[]> {
    const db = await getDB();
    const all = await db.getAllFromIndex('workouts', 'by-date');
    return all.reverse();
}

export async function deleteWorkout(id: string): Promise<void> {
    const db = await getDB();
    await db.delete('workouts', id);
    recordsChanged();
}

// === 種目マスタ ===

export async function getExercises(bodyPart: BodyPart): Promise<string[]> {
    const db = await getDB();
    const record = await db.get('exercises', bodyPart);
    if (record) {
        return record.exercises;
    }
    // デフォルト種目で初期化
    const defaults = DEFAULT_EXERCISES[bodyPart];
    await db.put('exercises', { bodyPart, exercises: defaults });
    recordsChanged();
    return defaults;
}

export async function addExercise(bodyPart: BodyPart, exerciseName: string): Promise<string[]> {
    const db = await getDB();
    const current = await getExercises(bodyPart);
    if (!current.includes(exerciseName)) {
        const updated = [...current, exerciseName];
        await db.put('exercises', { bodyPart, exercises: updated });
        recordsChanged();
        return updated;
    }
    return current;
}

export async function readJournal() {
    const db = await getDB();
    const tx = db.transaction(['workouts', 'sleep', 'meals', 'foods','bodyMetrics']);
    const [workouts, sleep, meals, foods,bodyMetrics] = await Promise.all([
        tx.objectStore('workouts').getAll(), tx.objectStore('sleep').getAll(),
        tx.objectStore('meals').getAll(), tx.objectStore('foods').getAll(), tx.objectStore('bodyMetrics').getAll(),
    ]);
    return { workouts, sleep, meals, foods,bodyMetrics };
}

// Allocate inside the same read/write transaction as the insert, including across tabs.
function numberMeal(record: Meal, existing: Meal | undefined, rows: Meal[]): Meal {
    if (existing?.dateJst === record.dateJst) {
        const { mealNumber: _ignored, ...fields } = record;
        return existing.mealNumber ? {...fields, mealNumber: existing.mealNumber} : fields;
    }
    const sameDay = rows.filter(m => m.dateJst === record.dateJst && m.id !== record.id);
    const last = sameDay.reduce((max, m) => Math.max(max, m.mealNumber ?? 0), sameDay.length);
    return {...record, mealNumber: last + 1};
}

export async function saveMeal(record: Meal, original?: Meal) {
    const validated = meal(record);
    const tx = (await getDB()).transaction('meals', 'readwrite');
    const current = await tx.store.get(record.id);
    if (JSON.stringify(current) !== JSON.stringify(original)) {
        throw Error('別の画面で食事が更新されました。最新の記録を開き直してください。');
    }
    const numbered = numberMeal(validated, current, await tx.store.getAll());
    await tx.store.put(current?.importHash ? {...numbered, importHash:current.importHash} : numbered);
    await tx.done;
    recordsChanged();
}

export async function swapMealOrder(first: Meal, second: Meal) {
    const tx = (await getDB()).transaction('meals', 'readwrite');
    const [a, b] = await Promise.all([tx.store.get(first.id), tx.store.get(second.id)]);
    if (!a || !b || a.dateJst !== b.dateJst || a.dateJst !== first.dateJst || !a.mealNumber || !b.mealNumber ||
        a.mealNumber !== first.mealNumber || b.mealNumber !== second.mealNumber)
        throw Error('順番が変わりました。最新の食事を確認してください。');
    await Promise.all([tx.store.put({...a, mealNumber:b.mealNumber}), tx.store.put({...b, mealNumber:a.mealNumber})]);
    await tx.done;
    recordsChanged();
}

export async function saveFood(record: Food) {
    await (await getDB()).put('foods', food(record));
    recordsChanged();
}

export async function importJournal(input: Input) {
    // Hash before opening the transaction. An identical import must preserve later local edits.
    const incomingMeals = await Promise.all((input.meals ?? []).map(async raw => {
        const record = meal(raw);
        const bytes = new TextEncoder().encode(JSON.stringify({...record,review:'pending'}));
        const hash = await crypto.subtle.digest('SHA-256', bytes);
        const importHash = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2,'0')).join('');
        return {record, importHash};
    }));
    const tx = (await getDB()).transaction(['sleep','meals'], 'readwrite');
    try {
        for (const record of input.sleep ?? []) await tx.objectStore('sleep').put(sleep(record));
        const meals = tx.objectStore('meals');
        for (const {record,importHash} of incomingMeals) {
            const current = await meals.get(record.id);
            if (current?.importHash !== importHash) {
                const numbered = numberMeal(record, current, await meals.getAll());
                await meals.put({...reviewImport(numbered, current), importHash});
            }
        }
        await tx.done;
        recordsChanged();
    } catch (error) {
        try { tx.abort(); } catch { /* The failed request already aborted it. */ }
        await tx.done.catch(() => {});
        throw error;
    }
}

const stores = ['bodyMetrics', 'workouts', 'exercises', 'sleep', 'meals', 'foods'] as const;

export async function exportDataAsJSON(): Promise<string> {
    const tx = (await getDB()).transaction(stores);
    const pairs = await Promise.all(stores.map(async key => [key, await tx.objectStore(key).getAll()]));
    return JSON.stringify(Object.fromEntries(pairs));
}

// Old backups contain the first three arrays. Restore by primary key, in a single transaction.
export async function importDataFromJSON(jsonStr: string): Promise<void> {
    const data = JSON.parse(jsonStr);
    if (!data || typeof data !== 'object' || data.schema || !stores.some(k => Array.isArray(data[k]))) {
        throw Error('バックアップ形式を確認してください。');
    }
    for (const key of stores) {
        if (key in data && !Array.isArray(data[key])) throw Error('バックアップ配列が不正です。');
    }
    const tx = (await getDB()).transaction(stores, 'readwrite');
    try {
        for (const key of stores) {
            for (const row of data[key] ?? []) {
                const value = key === 'sleep' ? sleep(row) : key === 'meals' ? meal(row) : key === 'foods' ? food(row) : row;
                if (key === 'meals' && typeof row.importHash === 'string' && /^[a-f0-9]{64}$/.test(row.importHash)) {
                    value.importHash = row.importHash;
                }
                await tx.objectStore(key).put(value);
            }
        }
        await tx.done;
        recordsChanged();
    } catch (error) {
        try { tx.abort(); } catch { /* The failed request already aborted it. */ }
        await tx.done.catch(() => {});
        throw error;
    }
}
