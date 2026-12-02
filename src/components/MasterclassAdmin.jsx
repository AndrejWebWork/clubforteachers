import { useEffect, useState } from "react";
import { api } from "../api";
import { Button, EuroDate, SuccessPop } from "./ui";

const inputClass = "h-11 w-full rounded-md border bg-card px-3 text-sm outline-none ring-ring focus:ring-2";
const blank = () => ({ title: "", description: "", date: "", time: "10:00", minutes: "90", joinInfo: "" });

export default function MasterclassAdmin() {
  const [draft, setDraft] = useState(blank);
  const [items, setItems] = useState([]);
  const [error, setError] = useState("");
  const [done, setDone] = useState(null);

  function load() {
    return api.masterclasses().then((data) => setItems(data.masterclasses || []));
  }

  useEffect(() => {
    load().catch((reason) => setError(reason.message));
  }, []);

  return (
    <div className="mt-8 grid gap-4">
      <SuccessPop title={done?.title} text={done?.text} onClose={() => setDone(null)} />
      {error && <p className="text-sm font-semibold text-brand-urgent">{error}</p>}
      <form
        className="panel grid gap-3"
        onSubmit={async (event) => {
          event.preventDefault();
          setError("");
          try {
            await api.addMasterclass({
              title: draft.title,
              description: draft.description,
              joinInfo: draft.joinInfo,
              minutes: Number(draft.minutes),
              date: draft.date,
              time: draft.time,
            });
            setDraft(blank());
            await load();
            setDone({ title: "Мастеркласот е зачуван", text: "Видлив е само за Мастер членови и за администраторот." });
          } catch (reason) {
            setError(reason.message);
          }
        }}
      >
        <h2 className="section-heading">Нов мастерклас</h2>
        <p className="text-sm text-muted-foreground">Мастеркласовите се отворени само за Мастер членови. Администраторот ги гледа сите.</p>
        <input required className={inputClass} placeholder="Наслов" value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} />
        <textarea required rows={3} className="min-h-20 rounded-md border bg-card px-3 py-2 text-sm" placeholder="Опис" value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} />
        <div>
          <span className="mb-1 block text-sm font-bold text-brand-deep">Датум и време</span>
          <EuroDate required value={draft.date} onChange={(date) => setDraft({ ...draft, date })} />
          <input required type="time" className="mt-2 h-11 w-full rounded-md border bg-card px-3 text-sm" value={draft.time} onChange={(event) => setDraft({ ...draft, time: event.target.value })} />
        </div>
        <input required type="number" min="1" className={inputClass} value={draft.minutes} onChange={(event) => setDraft({ ...draft, minutes: event.target.value })} />
        <textarea required rows={2} className="min-h-16 rounded-md border bg-card px-3 py-2 text-sm" placeholder="Информации за вклучување" value={draft.joinInfo} onChange={(event) => setDraft({ ...draft, joinInfo: event.target.value })} />
        <Button type="submit">Зачувај мастерклас</Button>
      </form>
      <section className="panel">
        <h2 className="section-heading">Закажани мастеркласови</h2>
        {items.length === 0 && <p className="text-sm text-muted-foreground">Сè уште нема закажан мастерклас.</p>}
        <div className="added-list divide-y">
          {items.map((item) => (
            <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
              <div>
                <b className="text-brand-deep">{item.title}</b>
                <p className="text-sm text-muted-foreground">{new Date(item.startsAt).toLocaleString("mk-MK")} · {item.minutes} минути</p>
              </div>
              <button
                type="button"
                className="row-delete"
                onClick={async () => {
                  setError("");
                  try {
                    await api.deleteMasterclass(item.id);
                    await load();
                  } catch (reason) {
                    setError(reason.message);
                  }
                }}
              >
                Избриши
              </button>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
