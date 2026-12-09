import { useState } from 'react';
import { inputs, type Meal } from '../analysis/model.mjs';
import { device } from '../sync/device';

export default function PhotoMeal({ day, onEstimate }: { day: string; onEstimate: (m: Meal) => void }) {
    const [id] = useState(() => crypto.randomUUID());
    const [file, setFile] = useState<File>();
    const [reply, setReply] = useState('');
    const [message, setMessage] = useState('');
    const cfg = device();
    const link = cfg?.readMeals && cfg.mealFile && 'https://drive.google.com/file/d/' + cfg.mealFile + '/view';
    const example = {schema:'iron-log.analysis', version:1, timeZone:'Asia/Tokyo', meals:[
        {id, dateJst:day, source:'写真からAI推定', origin:'photo', items:[
            {id:'item-1', name:'料理名', amount:null, unit:'g', nutrients:[
                {name:'energy',unit:'kcal',value:null,low:null,high:null,status:'unknown',source:null}
            ]}
        ]}
    ]};
    const prompt = 'この食事写真から料理と食べた量を推定し、次の形式で記録してください。日付と食事IDを維持し、食品ごとに別のitem IDを付けてください。各食品の摂取量に対するenergy(kcal)、protein・fat・carbohydrate(g)、分かるビタミン・ミネラルに出典を付けてください。写真推定はestimated、量や油の幅はlow/high、読める成分表示はreported、不明はnullとunknown。食事の順番はアプリで付けます。' +
        (link ? ' この端末の非公開 meals.json を同じファイルIDのまま更新してください。既存のmealsを維持し、この食事はidで追加・訂正します。今後この端末から新しい食事写真が届いたら、その食べた日（JST）と新しいUUIDを使い、同じ食事の訂正では元のUUIDを使ってください。写真はDriveに保存せず推定結果だけを記録します。書き込めないときはJSONだけ返してください。 ' + link : ' JSONだけを返してください。') +
        '\n' + JSON.stringify(example);
    async function share() {
        if (!file) return;
        try {
            await navigator.share({files:[file], text:prompt});
            setMessage('AIの画面で送信内容を確認してください。');
        } catch (err) {
            if ((err as Error).name !== 'AbortError') setMessage('指示をコピーし、AIの画面で写真を添付してください。');
        }
    }
    function apply() {
        try {
            const {meals} = inputs(reply.trim().replace(/^\x60\x60\x60(?:json)?\s*/i,'').replace(/\s*\x60\x60\x60$/,''), 'json');
            if (meals?.length !== 1 || meals[0].dateJst !== day)
                throw Error('選んだ日付の1食分のJSONを貼り付けてください。');
            onEstimate(meals[0]);
        } catch (err) { setMessage((err as Error).message); }
    }
    const canShare = !!file && !!navigator.canShare?.({files:[file], text:prompt});
    return <article>
        <h3>写真で記録</h3>
        <p>{link ? '初回は写真と指示をMuseに送ります。以降、Museが同じファイルに書き込めれば、写真を送るだけで推定結果がここに届きます。' : '写真と指示をMuseまたはChatGPTに送り、返ってきた推定結果を確認します。'}</p>
        <label>共有する写真を選ぶ<input type="file" accept="image/*" onChange={e => setFile(e.target.files?.[0])}/></label>
        {canShare && <button onClick={share}>写真と指示の共有先を選ぶ</button>}
        {file && !canShare && <p>AIのチャットでこの写真を添付してください。</p>}
        <button onClick={async () => {
            try { await navigator.clipboard.writeText(prompt); setMessage('AIへの指示をコピーしました。'); }
            catch { setMessage('「指示を表示」を開き、指示を選択してコピーしてください。'); }
        }}>AIへの指示をコピー</button>
        <details><summary>指示を表示</summary>
            <textarea aria-label="AIへの指示" readOnly value={prompt} />
        </details>
        <details open={!link || undefined}><summary>AIの返答を貼り付けて記録</summary>
            <label>AIが返したJSONを貼り付け<textarea value={reply} onChange={e => setReply(e.target.value)} /></label>
            <button disabled={!reply.trim()} onClick={apply}>推定結果を確認</button>
        </details>
        {message && <p role="status">{message}</p>}
    </article>;
}
