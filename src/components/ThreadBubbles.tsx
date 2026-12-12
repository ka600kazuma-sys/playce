import { dateText, timeText } from "@/lib/format";
import type { Post } from "@/lib/domain/messages";

// 会話の吹き出し。参加者の発言は左、主催者は右。表示のみ(本文は文字として出し、HTMLとして解釈しない)。
export function ThreadBubbles({ posts, participantLabel, organizerLabel }: { posts: Post[]; participantLabel: string; organizerLabel: string }) {
  const stamp = (n: number) => `${dateText(new Date(n).toISOString())} ${timeText(new Date(n).toISOString())}`;
  return (
    <ul className="space-y-3" aria-label="やりとり">
      {posts.map((p) => {
        const org = p.from === "organizer";
        return (
          <li key={p.id} className={`flex flex-col ${org ? "items-end" : "items-start"}`}>
            <span className="mb-0.5 px-1 text-xs font-semibold text-gray-600">{org ? organizerLabel : participantLabel}</span>
            <p className={`max-w-[85%] whitespace-pre-wrap break-words rounded-2xl px-4 py-2.5 ${org ? "rounded-tr-sm bg-navy-deep text-white" : "rounded-tl-sm border border-gray-300 bg-gray-100 text-gray-900"}`}>{p.body}</p>
            <span className="mt-0.5 px-1 text-xs text-gray-500">{stamp(p.at)}</span>
          </li>
        );
      })}
    </ul>
  );
}
