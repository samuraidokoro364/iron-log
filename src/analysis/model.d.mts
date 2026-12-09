import type { WorkoutEntry, BodyMetric } from '../types';

export type Kind = 'sleep' | 'meals' | 'sets' | 'bodyMetrics';
export type CsvKind = Kind | 'totals';
export type Status = 'reported' | 'estimated' | 'unknown';
export interface Nutrient {
    name: string;
    unit: string;
    value: number | null;
    low: number | null;
    high: number | null;
    status: Status;
    source: string | null;
}
export interface Food {
    id: string;
    name: string;
    amount: number | null;
    unit: string | null;
    nutrients: Nutrient[];
}
export interface Meal {
    mealNumber?: number;
    id: string;
    dateJst: string;
    name: string;
    source: string;
    origin: 'manual' | 'photo' | 'import';
    review: 'pending' | 'confirmed';
    items: Food[];
}
export interface Sleep {
    id: string;
    dateJst: string;
    source: string;
    method: 'usage_gap' | 'measured' | 'self_report' | 'unknown';
    status: Status | 'measured';
    bedFrom: string | null;
    bedTo: string | null;
    wakeFrom: string | null;
    wakeTo: string | null;
    minutes: number | null;
    minMinutes: number | null;
    maxMinutes: number | null;
    evidence: string | null;
}
export interface Total {
    name: string;
    unit: string;
    value: number | null;
    low: number | null;
    high: number | null;
    coverage: 'unknown' | 'partial' | 'complete';
    knownItems: number;
    totalItems: number;
    estimated: boolean;
    sources: string[];
}
export interface SetTime {
    dateJst: string | null;
    performedAt: string | null;
    timeStatus: string;
}
export interface TrainingSet extends SetTime {
    id: string;
    source: string;
    exercise: string | null;
    setOrder: number | null;
    weightKg: number | null;
    reps: number | null;
    repsStatus: string;
}
interface Summary {
    status: 'recorded' | 'no_record';
    ids: string[];
}
interface Export {
    schema: string;
    version: number;
    timeZone: string;
    sleep?: Sleep[];
    meals?: (Meal & { nutrients: Total[] })[];
    sets?: TrainingSet[];
    bodyMetrics?: (SetTime & {id:string; source:string; weightKg:number|null; bodyFatPct:number|null})[];
    days: { dateJst: string; sleep?: Summary; meals?: Summary & { nutrients: Total[] }; sets?: Summary; bodyMetrics?: Summary }[];
}
export const schema: 'iron-log.analysis', timeZone: 'Asia/Tokyo', macros: Record<string, string>;
export function sleep(raw: unknown): Sleep;
export function food(raw: unknown): Food;
export function meal(raw: unknown): Meal;
export function jst(value: Date | string | number): string;
export function totals(items: Food[]): Total[];
export function workoutTime(value: string, hint?: string): SetTime;
export function training(records: WorkoutEntry[]): TrainingSet[];
export function analysis(
    store: { sleep: Sleep[]; meals: Meal[]; bodyMetrics?: BodyMetric[] },
    workouts: WorkoutEntry[],
    selected: Kind[],
): Export;
export function exportCsv(out: Export, kind: CsvKind): string;
export interface Input {
    sleep?: Sleep[];
    meals?: Meal[];
}
export function inputs(text: string, format: 'json' | 'csv', allowEmptySleepCsv?:boolean): Input;
export function reviewImport(incoming: Meal, previous?: Meal): Meal;
