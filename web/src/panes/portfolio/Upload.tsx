// "Add a statement": the owner's documents come in from here, not from Drive or Gmail. A file is cut into pieces of at most
// 500 KB and sent one by one (POST /api/documents); the last piece starts the reading Job, and the page polls
// GET /api/documents/:id until the Job has said what it found. The reason a file failed is a code, worded here in EN and BN.
import {
  documentRoutes,
  routePath,
  UPLOAD_CHUNK_BYTES,
  UPLOAD_EXTENSIONS,
  UPLOAD_MAX_BYTES,
  UploadStatus,
} from "@stockpilot/contract";
import { useEffect, useRef, useState } from "react";
import { useWords } from "../../words";

type Line = {
  key: number;
  name: string;
  state: "waiting" | "reading" | "done" | "failed";
  kind: string | null;
  text: string;
};

/** The bytes of a file; FileReader works in every browser and in the test DOM. */
const bytesOf = (file: File) =>
  new Promise<Uint8Array>((ok, no) => {
    const r = new FileReader();
    r.onload = () => ok(new Uint8Array(r.result as ArrayBuffer));
    r.onerror = () => no(r.error);
    r.readAsArrayBuffer(file);
  });
const base64 = (b: Uint8Array) => {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
};
const newId = () =>
  `up-${(globalThis.crypto?.randomUUID?.() ?? `${Date.now()}${Math.random().toString(36).slice(2)}`)
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "")
    .slice(0, 36)}`;

export function Upload({ pollMs = 3000 }: { pollMs?: number }) {
  const t = useWords();
  const [lines, setLines] = useState<Line[]>([]);
  const next = useRef(0);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const set = (key: number, patch: Partial<Line>) =>
    alive.current && setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const failed = (key: number, code: string) =>
    set(key, { state: "failed", text: t(`documents.reason.${code}`) });

  /** What a final status says, in words. */
  const worded = (s: UploadStatus): Partial<Line> => {
    if (s.state === "failed")
      return { state: "failed", text: t(`documents.reason.${s.message ?? "broken"}`) };
    const c = s.counts;
    if (!c) return { state: "done", text: "" };
    return {
      state: "done",
      kind: t(`documents.kind.${c.kind}`),
      text: c.stored
        ? t("documents.done")
            .replace("{found}", String(c.found))
            .replace(
              "{unit}",
              t(c.kind === "fidelity_lots" ? "documents.unit.lots" : "documents.unit.trades"),
            )
            .replace("{already}", String(c.already))
        : t("documents.notStored"),
    };
  };

  async function send(key: number, file: File) {
    const id = newId();
    try {
      const bytes = await bytesOf(file);
      const total = Math.max(1, Math.ceil(bytes.length / UPLOAD_CHUNK_BYTES));
      let last: UploadStatus | null = null;
      for (let seq = 0; seq < total; seq++) {
        const data = base64(
          bytes.subarray(seq * UPLOAD_CHUNK_BYTES, (seq + 1) * UPLOAD_CHUNK_BYTES),
        );
        const res = await fetch("/api/documents", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ id, name: file.name, seq, total, data }),
        });
        if (!res.ok) return failed(key, "network");
        last = UploadStatus.parse(await res.json());
      }
      set(key, { state: "reading", text: t("documents.reading") });
      let s = last;
      while (alive.current && s && s.state !== "done" && s.state !== "failed") {
        await new Promise((r) => setTimeout(r, pollMs));
        const res = await fetch(routePath(documentRoutes.status, { id }));
        if (!res.ok) return failed(key, "network");
        s = UploadStatus.parse(await res.json());
      }
      if (s) set(key, worded(s));
    } catch {
      failed(key, "network");
    }
  }

  function add(files: FileList | File[]) {
    for (const file of Array.from(files)) {
      const key = next.current++;
      const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
      const base: Line = {
        key,
        name: file.name,
        state: "waiting",
        kind: null,
        text: t("documents.waiting"),
      };
      const refused = !(UPLOAD_EXTENSIONS as readonly string[]).includes(ext)
        ? "type"
        : file.size > UPLOAD_MAX_BYTES
          ? "too_big"
          : null;
      setLines((ls) => [
        ...ls,
        refused ? { ...base, state: "failed", text: t(`documents.reason.${refused}`) } : base,
      ]);
      if (!refused) void send(key, file);
    }
  }

  return (
    <section className="pf-card pf-up" data-testid="pf-upload" id="upload-statement">
      <h2>{t("documents.title")}</h2>
      <p className="k-note">{t("documents.about")}</p>
      <label
        className="pf-drop"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          add(e.dataTransfer.files);
        }}
      >
        <span>{t("documents.drop")}</span>
        <input
          type="file"
          multiple
          accept=".pdf,.xlsx,.csv"
          data-testid="upload-input"
          aria-label={t("documents.choose")}
          onChange={(e) => {
            add(e.target.files ?? []);
            e.target.value = "";
          }}
        />
      </label>
      {lines.length > 0 && (
        <ul className="pf-up-list" aria-live="polite">
          {lines.map((l) => (
            <li key={l.key} data-state={l.state}>
              <b>{l.name}</b>
              {l.kind ? <span className="k-note"> · {l.kind}</span> : null}
              <br />
              <span className={l.state === "failed" ? "dn" : "k-note"}>{l.text}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
