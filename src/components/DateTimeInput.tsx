import { jst } from '../analysis/model.mjs';

interface DateTimeInputProps {
    value: string;
    onChange: (val: string) => void;
}

function formatNow(): string {
    return jst(new Date()).slice(0, 16);
}

export { formatNow };

export default function DateTimeInput({ value, onChange }: DateTimeInputProps) {
    return (
        <div className="form-row">
            <label className="form-label">記録日時（JST）</label>
            <input
                type="datetime-local"
                className="form-input"
                value={value}
                onChange={(e) => onChange(e.target.value)}
            />
        </div>
    );
}
