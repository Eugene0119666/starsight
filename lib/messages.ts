import { fmtSen } from "./quote";

/** WhatsApp text the planner copies to the client. Fixed templates: the RM figure always comes from code. */

export type Lang = "en" | "ms" | "zh";

export const LANGS: { v: Lang; label: string }[] = [
  { v: "en", label: "English" },
  { v: "ms", label: "Bahasa Melayu" },
  { v: "zh", label: "中文" },
];

export interface MessageInput {
  client: string;
  studio: string;
  url: string;
  /** Item quote total in sen, or null to leave the price out. */
  totalSen: number | null;
}

export function clientMessage(lang: Lang, m: MessageInput): string {
  const who = m.client.trim() || { en: "there", ms: "tuan/puan", zh: "您" }[lang];
  const price = m.totalSen !== null && m.totalSen > 0 ? fmtSen(m.totalSen) : null;
  switch (lang) {
    case "ms":
      return [
        `Salam ${who}, ini pratonton majlis anda daripada ${m.studio}:`,
        m.url,
        `Anda boleh melihat ruang majlis dalam 3D, mencuba tema warna${price ? ` dan menyemak sebut harga (${price})` : ""}.`,
        `Tekan "Approve" jika setuju, atau beritahu kami apa yang perlu diubah.`,
      ].join("\n");
    case "zh":
      return [
        `${who}您好，这是 ${m.studio} 为您准备的活动预览：`,
        m.url,
        `您可以用 3D 查看场地、试试配色主题${price ? `，并查看报价（${price}）` : ""}。`,
        `满意的话请按 "Approve"，如需修改也请告诉我们。`,
      ].join("\n");
    default:
      return [
        `Hi ${who}, here is your event preview from ${m.studio}:`,
        m.url,
        `You can look around the space in 3D, try the colour themes${price ? ` and check the quote (${price})` : ""}.`,
        `Press "Approve" if you are happy, or tell us what to change.`,
      ].join("\n");
  }
}

/** Opens WhatsApp with the text filled in; the planner picks the contact. */
export function whatsappLink(text: string): string {
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}
