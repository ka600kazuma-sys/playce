import { STATUS_ORDER, SPORTS, SPORT_LABEL, STATUS_LABEL, type EventInput } from "@/lib/domain/events";
import { toLocalInput } from "@/lib/format";

const f = "mt-1 block w-full rounded border p-3 text-base";

export function EventForm({ action, event, withRepeat, money }: { action: (fd: FormData) => Promise<void>; event?: EventInput; withRepeat?: boolean; money: boolean }) {
  const sportLocked = !money && !!event && event.feeYen > 0; // 有料の開催の競技は、スタンプの付与先になるため
  return (
    <form action={action} className="space-y-3">
      <label className="block text-sm font-semibold">タイトル<input name="title" required maxLength={100} defaultValue={event?.title} className={f} /></label>
      <label className="block text-sm font-semibold">競技
        <select name="sport" disabled={sportLocked} defaultValue={event?.sport ?? "badminton"} className={f}>{SPORTS.map((s) => <option key={s} value={s}>{SPORT_LABEL[s]}</option>)}</select>
      </label>
      {sportLocked && <input type="hidden" name="sport" value={event.sport} />}
      <label className="block text-sm font-semibold">場所<input name="venue" required maxLength={100} defaultValue={event?.venue} className={f} /></label>
      <div className="grid grid-cols-2 gap-2">
        <label className="block text-sm font-semibold">開始（日本時間）<input type="datetime-local" name="startAt" required defaultValue={event && toLocalInput(event.startAt)} className={f} /></label>
        <label className="block text-sm font-semibold">終了<input type="datetime-local" name="endAt" required defaultValue={event && toLocalInput(event.endAt)} className={f} /></label>
      </div>
      <div className="grid grid-cols-2 gap-2">
        {money && <label className="block text-sm font-semibold">参加費（円/人）<input type="number" name="feeYen" min={0} max={1000000} required defaultValue={event?.feeYen ?? 0} className={f} /></label>}
        <label className="block text-sm font-semibold">定員（空欄＝なし）<input type="number" name="capacity" min={1} max={10000} defaultValue={event?.capacity ?? ""} className={f} /></label>
      </div>
      {money && <label className="block text-sm font-semibold">スタンプ倍率キャンペーン(付与済みのポイントは変わりません)
        <select name="stampMultiplier" defaultValue={String(event?.stampMultiplier ?? 1)} className={f}>
          <option value="1">通常(1ポイント)</option><option value="2">2倍(2ポイント)</option><option value="3">3倍(3ポイント)</option>
        </select>
      </label>}
      {!money && <p className="text-xs text-gray-500">新しく作る開催は、下書きになります。</p>}
      <label className="block text-sm font-semibold">持ち物<textarea name="belongings" maxLength={500} defaultValue={event?.belongings} className={f} rows={2} /></label>
      <label className="block text-sm font-semibold">注意事項<textarea name="notes" maxLength={1000} defaultValue={event?.notes} className={f} rows={3} /></label>
      <label className="block text-sm font-semibold">公開状態
        <select name="status" defaultValue={event?.status ?? "published"} className={f}>{STATUS_ORDER.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}</select>
      </label>
      <p className="text-xs text-gray-500">「公開中」にすると、保存した時点で、公開カレンダーに表示され、参加申込を受け付けます。準備中のときは「下書き」にしてください。</p>
      {withRepeat && (
        <label className="block text-sm font-semibold">毎週くり返す回数（0＝1回のみ・最大26）
          <input type="number" name="repeatWeeks" min={0} max={26} defaultValue={0} className={f} />
        </label>
      )}
      {money && <p className="text-xs text-gray-500">料金を変更しても、すでに申込済みの人の料金は申込時のまま維持されます。</p>}
      <button className="w-full rounded bg-black p-3 font-semibold text-white">保存</button>
    </form>
  );
}
