import { useEffect, useRef, useState } from "react";
import { Trash2 } from "lucide-react";
import { Link } from "react-router-dom";
import { useApp } from "../compositor/AppCompositor";
import { api } from "../api";
import { placeCover, placeFile, uploadStatus, uploadVideoFile } from "../media";
import TrainingAdmin from "../components/TrainingAdmin";
import MasterclassAdmin from "../components/MasterclassAdmin";
import FeedAdmin from "../components/FeedAdmin";
import EventAdmin from "../components/EventAdmin";
import { Button, FilePick, OtherSelect, PageHeader, SuccessPop, uploadFailed } from "../components/ui";

const profiles = ["Наставник", "Педагог", "Психолог", "Специјален едукатор", "Дефектолог", "Раководител"];

const tabs = [
  ["accounts", "Сметки"],
  ["files", "Прилози"],
  ["mail", "Пошта"],
  ["trainings", "Обуки"],
  ["notices", "Огласи"],
  ["calendar", "Календар"],
  ["events", "Настани"],
];

function Field({ label, children }) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-bold text-brand-deep">{label}</span>
      {children}
    </label>
  );
}

const inputClass = "h-11 w-full rounded-md border bg-card px-3 text-sm outline-none ring-ring focus:ring-2";

function csvCell(value) {
  return `"${String(value).replaceAll('"', '""')}"`;
}

function downloadLogins(rows) {
  const csv = ["\uFEFFе-пошта,име,лозинка", ...rows.map((row) => [row.email, row.name, row.password].map(csvCell).join(","))].join("\n");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  link.download = "clenovi-lozinki.csv";
  link.click();
  URL.revokeObjectURL(link.href);
}

export default function Admin() {
  const { signedIn, isAdmin, authReady, profile } = useApp();
  const [tab, setTab] = useState("accounts");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [done, setDone] = useState(null);
  const [accounts, setAccounts] = useState([]);
  const [videos, setVideos] = useState([]);
  const [files, setFiles] = useState([]);
  const [messages, setMessages] = useState([]);
  const [accountForm, setAccountForm] = useState({ name: "", email: "", password: "", role: "teacher", school: "", title: "" });
  const [videoForm, setVideoForm] = useState({ title: "", description: "", url: "", trainingId: "", modulePosition: "1" });
  const [lessonTrainings, setLessonTrainings] = useState([]);
  const [imported, setImported] = useState([]);
  const [uploadNote, setUploadNote] = useState("");
  const [storageMode, setStorageMode] = useState("local");
  const videoFile = useRef(null);
  const memberFile = useRef(null);
  const [mailForm, setMailForm] = useState({ subject: "", message: "", audience: "all", recipientIds: [], attachmentIds: [] });
  const [memberQuery, setMemberQuery] = useState("");
  const [memberFilter, setMemberFilter] = useState("сите");
  const [resets, setResets] = useState([]);
  const [freshPassword, setFreshPassword] = useState(null);
  const [fileForm, setFileForm] = useState({ title: "", kind: "Прирачник", source: "LEAD" });
  const resourceKinds = ["Прирачник", "Презентација", "Работен лист", "Видео", "Линк", "Алатка", "Друго"];

  async function load() {
    const [accountData, videoData, fileData, mailData, trainingData] = await Promise.all([
      api.accounts(),
      api.videos(),
      api.attachments(),
      api.mail(),
      api.trainings(),
    ]);
    setAccounts(accountData.accounts);
    setVideos(videoData.videos);
    setFiles(fileData.attachments);
    setMessages(mailData.messages);
    setLessonTrainings(trainingData.trainings || []);
    const storage = await api.mediaStorage().catch(() => ({ mode: "local" }));
    setStorageMode(storage.mode || "local");
  }

  useEffect(() => {
    if (!isAdmin) return;
    load().catch((reason) => setError(reason.message));
  }, [isAdmin]);

  async function run(action, upload = false) {
    setError("");
    setNotice("");
    try {
      await action();
      await load();
    } catch (reason) {
      setUploadNote("");
      setError(reason.message);
      if (upload) uploadFailed(reason.message);
    }
  }

  if (!authReady) return <section className="panel">Се проверува најавата...</section>;

  if (!signedIn || !isAdmin) {
    return (
      <>
        <PageHeader eyebrow="Само за раководител" title="Админ панел" description="Сметки, материјали и пошта не се достапни за наставнички сметки." />
        <section className="panel max-w-xl">
          <p className="text-sm leading-6 text-muted-foreground">
            {signedIn
              ? "Најавени сте како наставник. Можете да објавувате на форумот и да ги гледате материјалите, без алатките на раководителот."
              : "Најавете се со сметката на раководителот за да го отворите панелот."}
          </p>
          {!signedIn && (
            <Button asChild className="mt-4">
              <Link to="/najava">Најави се</Link>
            </Button>
          )}
        </section>
      </>
    );
  }

  return (
    <>
      <PageHeader
        eyebrow="Раководител"
        title="Админ панел"
        description="Отворање сметки, видеоматеријали, прилози и пораки до наставниците. Наставниците го немаат овој дел."
      />
      <div className="mb-5 flex flex-wrap gap-x-4 gap-y-2">
        {tabs.map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={`sort-chip ${tab === id ? "active" : ""}`}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>
      {error && <p className="mb-4 text-sm font-semibold text-brand-urgent">{error}</p>}
      {notice && <p className="mb-4 text-sm font-semibold text-brand-deep">{notice}</p>}
      <SuccessPop title={done?.title} text={done?.text} onClose={() => setDone(null)} />

      {tab === "trainings" && (
        <>
          <TrainingAdmin />
          <MasterclassAdmin />
        </>
      )}
      {tab === "notices" && <FeedAdmin kind="notice" />}
      {tab === "calendar" && <FeedAdmin kind="calendar" />}
      {tab === "events" && <EventAdmin />}

      {tab === "accounts" && (
        <>
        <div className="admin-split form-wide">
          <form
            className="panel grid gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              run(async () => {
                await api.createAccount({
                  ...accountForm,
                  title: accountForm.title.trim() || accountForm.profile,
                });
                setAccountForm({ name: "", email: "", password: "", role: "teacher", school: "", title: "" });
                setNotice("Сметката е отворена.");
              });
            }}
          >
            <h2 className="section-heading">Нова сметка</h2>
            <Field label="Име и презиме">
              <input className={inputClass} value={accountForm.name} onChange={(event) => setAccountForm({ ...accountForm, name: event.target.value })} required />
            </Field>
            <Field label="Е-пошта">
              <input type="email" className={inputClass} value={accountForm.email} onChange={(event) => setAccountForm({ ...accountForm, email: event.target.value })} required />
            </Field>
            <Field label="Привремена лозинка">
              <input type="text" className={inputClass} value={accountForm.password} onChange={(event) => setAccountForm({ ...accountForm, password: event.target.value })} minLength={8} required />
            </Field>
            <Field label="Училиште">
              <input className={inputClass} value={accountForm.school} onChange={(event) => setAccountForm({ ...accountForm, school: event.target.value })} />
            </Field>
            <Field label="Позиција">
              <input className={inputClass} value={accountForm.title} onChange={(event) => setAccountForm({ ...accountForm, title: event.target.value })} placeholder="Наставник по ..." />
            </Field>
            <Field label="Улога">
              <OtherSelect
                className={inputClass}
                options={profiles}
                value={accountForm.profile || "Наставник"}
                placeholder="на пр. директор"
                onChange={(profile) => setAccountForm({
                  ...accountForm,
                  profile,
                  role: profile === "Раководител" ? "admin" : "teacher",
                })}
              />
            </Field>
            <Button type="submit">Отвори сметка</Button>
          </form>
          <section className="panel">
            <h2 className="section-heading">Внес од датотека</h2>
            <p className="mb-3 text-sm text-muted-foreground">
              CSV или Word со е-пошти. Клубот отвора наставнички сметки, смислува лозинка за секоја и ја дава само во овој список и во CSV-от.
            </p>
            <form
              className="mb-4 flex flex-wrap items-center gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                const file = memberFile.current?.files?.[0];
                if (!file) return;
                run(async () => {
                  const data = await api.importAccounts(file);
                  setImported(data.created);
                  memberFile.current.value = "";
                  const missed = data.skipped.length ? ` Прескокнати: ${data.skipped.length}.` : "";
                  setNotice(`Отворени се ${data.created.length} сметки.${missed}`);
                }, true);
              }}
            >
              <FilePick inputRef={memberFile} accept=".csv,.txt,.docx,text/csv,application/vnd.openxmlformats-officedocument.wordprocessingml.document" required />
              <Button type="submit">Внеси и направи лозинки</Button>
              {imported.length > 0 && (
                <Button type="button" variant="outline" onClick={() => downloadLogins(imported)}>Преземи CSV</Button>
              )}
            </form>
            {imported.length > 0 && (
              <div className="added-list mb-5 overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="text-brand-deep">
                      <th className="py-2 pr-3">Е-пошта</th>
                      <th className="py-2 pr-3">Име</th>
                      <th className="py-2">Лозинка</th>
                    </tr>
                  </thead>
                  <tbody>
                    {imported.map((row) => (
                      <tr key={row.email} className="border-t">
                        <td className="py-2 pr-3">{row.email}</td>
                        <td className="py-2 pr-3">{row.name}</td>
                        <td className="py-2 font-bold">{row.password}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
        <section className="panel mt-5">
            <h2 className="section-heading">Барања за нова лозинка</h2>
            <Button type="button" variant="outline" className="mb-3" onClick={() => api.passwordResets().then((data) => setResets(data.requests || [])).catch((reason) => setError(reason.message))}>Освежи барања</Button>
            {!resets.length && <p className="mb-4 text-sm text-muted-foreground">Нема отворени барања.</p>}
            {resets.map((item) => (
              <p key={item.id} className="text-sm">{item.name || "Член"} · {item.email}</p>
            ))}
            <h2 className="section-heading mt-6">Членови</h2>
            <input className={`${inputClass} mb-3`} placeholder="Пребарај по име или е-пошта" value={memberQuery} onChange={(event) => setMemberQuery(event.target.value)} />
            <div className="mb-3 flex flex-wrap gap-2">
              {[["сите", "Сите"], ["osnovno", "Основно"], ["polno", "Мастер"]].map(([id, label]) => (
                <button key={id} type="button" className={`sort-chip ${memberFilter === id ? "active" : ""}`} onClick={() => setMemberFilter(id)}>{label}</button>
              ))}
            </div>
            {freshPassword && <p className="mb-3 text-sm font-bold text-brand-deep">Нова лозинка за {freshPassword.email}: {freshPassword.password}. Се гледа само сега.</p>}
            <div className="member-board">
              {accounts.filter((account) => {
                const hay = `${account.name} ${account.email}`.toLocaleLowerCase("mk");
                if (memberQuery && !hay.includes(memberQuery.toLocaleLowerCase("mk"))) return false;
                if (memberFilter === "сите") return true;
                return (account.membership === "polno" ? "polno" : "osnovno") === memberFilter;
              }).map((account) => {
                const job = account.title || (account.role === "admin" ? "Раководител" : "Наставник");
                return (
                <div key={account.id} className="grid gap-2 border-b py-3 lg:grid-cols-[minmax(0,1fr)_220px_minmax(180px,1fr)_auto] lg:items-center">
                  <div>
                    <b className="text-brand-deep">{account.name}</b>
                    <p className="text-sm text-muted-foreground">{account.email} · {account.school} · {job}</p>
                    <Link className="text-sm font-bold text-primary underline" to={`/clenovi/${account.id}`}>Преглед на профил</Link>
                  </div>
                  <div className="grid gap-2">
                  <OtherSelect
                    className={inputClass}
                    options={profiles}
                    value={job}
                    placeholder="на пр. директор"
                    onChange={(profile) => {
                      if (!profile) return;
                      run(() => api.setProfile(account.id, profile));
                    }}
                  />
                  <select
                    className={inputClass}
                    value={account.membership === "polno" ? "polno" : "osnovno"}
                    onChange={(event) => run(() => api.setMembership(account.id, event.target.value))}
                  >
                    <option value="osnovno">Основно членство</option>
                    <option value="polno">Мастер членство</option>
                  </select>
                  </div>
                  <form className="flex gap-2" onSubmit={(event) => {
                    event.preventDefault();
                    const form = event.currentTarget;
                    const password = new FormData(form).get("password");
                    if (!password || String(password).length < 8) return;
                    run(async () => {
                      await api.setPassword(account.id, String(password));
                      setFreshPassword({ email: account.email, password: String(password) });
                      form.reset();
                    });
                  }}>
                    <input name="password" className={inputClass} placeholder="Нова лозинка" minLength={8} />
                    <Button type="submit">Постави</Button>
                  </form>
                  {account.id !== profile.accountId && (
                    <button
                      type="button"
                      className="row-delete inline-flex items-center gap-1.5"
                      onClick={() => {
                        if (!window.confirm(`Да се избрише членот ${account.name}?`)) return;
                        run(() => api.deleteAccount(account.id));
                      }}
                    >
                      <Trash2 className="h-4 w-4" />
                      Избриши
                    </button>
                  )}
                </div>
              );})}
            </div>
        </section>
        </>
      )}

      {tab === "videos" && (
        <div className="admin-split">
          <form
            className="panel grid"
            onSubmit={(event) => {
              event.preventDefault();
              const file = videoFile.current?.files?.[0];
              const title = videoForm.title.trim();
              run(async () => {
                setUploadNote("");
                const url = file ? await uploadVideoFile(file, (update) => setUploadNote(uploadStatus(update))) : videoForm.url.trim();
                await api.addVideo({ title: videoForm.title, description: videoForm.description, url });
                const chosen = lessonTrainings.find((item) => item.id === videoForm.trainingId);
                if (chosen) {
                  await api.updateTraining(chosen.id, {
                    title: chosen.title,
                    category: chosen.category,
                    description: chosen.description,
                    duration: chosen.duration,
                    format: chosen.format,
                    level: chosen.level,
                    status: chosen.status,
                    videoUrl: url,
                    module: chosen.module,
                    modulePosition: Number(videoForm.modulePosition),
                  });
                }
                setVideoForm({ title: "", description: "", url: "", trainingId: "", modulePosition: "1" });
                if (videoFile.current) videoFile.current.value = "";
                setUploadNote("");
                setDone({
                  title: "Видеото е прикачено",
                  text: chosen ? `„${title}“ е во обуката „${chosen.title}“. Наставниците го гледаат кога ќе ја отворат обуката.` : `„${title}“ е зачувано во листата. Изберете обука за да се појави кај Обуки.`,
                });
              }, Boolean(file));
            }}
          >
            <h2 className="section-heading">Ново видео</h2>
            <p className="text-sm text-muted-foreground">
              Видеото влегува во избраниот модул од обуката. Прилогот се појавува кај Ресурси и раководителот може да го отстрани.
              {storageMode === "remote"
                ? " Директното качување е до 500 MB. За подолга снимка залепете јавен Google Drive линк."
                : " Снимката се стеснува до 1080p пред да се зачува."}
            </p>
            <Field label="Обука">
              <select className={inputClass} value={videoForm.trainingId} onChange={(event) => setVideoForm({ ...videoForm, trainingId: event.target.value })} required>
                <option value="">Избери обука</option>
                {lessonTrainings.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
              </select>
            </Field>
            <Field label="Модул">
              <select className={inputClass} value={videoForm.modulePosition} onChange={(event) => setVideoForm({ ...videoForm, modulePosition: event.target.value })}>
                <option value="1">Модул 1</option>
                <option value="2">Модул 2</option>
              </select>
            </Field>
            <Field label="Наслов">
              <input className={inputClass} value={videoForm.title} onChange={(event) => setVideoForm({ ...videoForm, title: event.target.value })} required />
            </Field>
            <Field label="Опис">
              <textarea className="min-h-28 w-full rounded-md border bg-card px-3 py-2 text-sm" rows={5} value={videoForm.description} onChange={(event) => setVideoForm({ ...videoForm, description: event.target.value })} />
            </Field>
            <Field label="Видеодатотека">
              <FilePick inputRef={videoFile} accept="video/mp4,video/webm,video/quicktime" />
            </Field>
            <Field label="Или готов https линк">
              <input className={inputClass} value={videoForm.url} onChange={(event) => setVideoForm({ ...videoForm, url: event.target.value })} placeholder="https://..." />
            </Field>
            {uploadNote && <p className="text-sm font-bold text-brand-deep">{uploadNote}</p>}
            <Button type="submit">Додај видео</Button>
          </form>
          <section className="panel">
            <h2 className="section-heading">Додадени видеа</h2>
            {videos.length === 0 && <p className="text-sm text-muted-foreground">Сè уште нема видеа.</p>}
            <div className="added-list divide-y">
            {videos.map((video) => (
              <div key={video.id} className="py-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <b className="min-w-0 flex-1 text-brand-deep">{video.title}</b>
                  <button type="button" className="row-delete" onClick={() => run(() => api.deleteVideo(video.id))}>Избриши</button>
                </div>
                <p className="mt-1 text-sm text-muted-foreground">{video.description}</p>
                {video.url && <p className="mt-1 text-sm font-bold text-primary">Снимката е поставена</p>}
              </div>
            ))}
            </div>
          </section>
        </div>
      )}

      {tab === "files" && (
        <div className="admin-split">
          <form
            className="panel grid"
            onSubmit={(event) => {
              event.preventDefault();
              const file = event.currentTarget.elements.file.files?.[0];
              const cover = event.currentTarget.elements.cover?.files?.[0];
              if (!file) return;
              if (file.size > 4 * 1024 * 1024) {
                setError("Прилогот мора да биде до 4 MB.");
                uploadFailed("Прилогот мора да биде до 4 MB.");
                return;
              }
              const form = event.currentTarget;
              run(async () => {
                const placed = await placeFile(file);
                await api.addAttachment({
                  name: file.name,
                  title: fileForm.title,
                  kind: fileForm.kind,
                  source: fileForm.source,
                  mime: file.type,
                  ...(placed.url ? { url: placed.url, size: placed.size } : { data: placed.data }),
                  ...(cover ? await placeCover(cover) : {}),
                });
                form.reset();
                setFileForm({ title: "", kind: "Прирачник", source: "LEAD" });
                setNotice("Прилогот е прикачен.");
              }, true);
            }}
          >
            <h2 className="section-heading">Прикачи датотека</h2>
            <p className="text-sm text-muted-foreground">Прилогот веднаш се појавува во Ресурси, во избраниот вид и извор.</p>
            <Field label="Наслов">
              <input className={inputClass} value={fileForm.title} onChange={(event) => setFileForm({ ...fileForm, title: event.target.value })} placeholder="Ако е празно, се користи името на датотеката" />
            </Field>
            <Field label="Вид">
              <OtherSelect
                className={inputClass}
                options={resourceKinds}
                value={fileForm.kind}
                placeholder="Внесете вид"
                onChange={(kind) => setFileForm({ ...fileForm, kind })}
              />
            </Field>
            <Field label="Се појавува во">
              <select className={inputClass} value={fileForm.source} onChange={(event) => setFileForm({ ...fileForm, source: event.target.value })}>
                <option value="LEAD">Ресурси од LEAD</option>
                <option value="Наставници">Ресурси од наставници</option>
              </select>
            </Field>
            <FilePick name="file" required />
            <FilePick name="cover" accept="image/jpeg,image/png,image/webp,image/gif" buttonLabel="Прикачи насловна слика" />
            <Button type="submit">Прикачи</Button>
          </form>
          <section className="panel">
            <h2 className="section-heading">Додадени прилози</h2>
            {files.length === 0 && <p className="text-sm text-muted-foreground">Сè уште нема прилози.</p>}
            <div className="added-list divide-y">
            {files.map((file) => (
              <div key={file.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <a className="min-w-0 flex-1 break-all font-bold text-brand-deep" href={file.url} download>{file.name}</a>
                <button type="button" className="row-delete" onClick={() => run(() => api.deleteAttachment(file.id))}>Избриши</button>
              </div>
            ))}
            </div>
          </section>
        </div>
      )}

      {tab === "mail" && (
        <div className="admin-split">
          <form
            className="panel grid gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              run(async () => {
                await api.sendMail(mailForm);
                setMailForm({ subject: "", message: "", audience: "all", recipientIds: [], attachmentIds: [] });
                setNotice("Пораката е испратена. Членовите ја гледаат во Пораки.");
              });
            }}
          >
            <h2 className="section-heading">Порака до наставници</h2>
            <p className="text-sm text-muted-foreground">Се појавува кај членовите во Пораки, во менито на платформата.</p>
            <div className="flex flex-wrap gap-3 text-sm font-semibold text-brand-deep">
              {[["all", "Сите"], ["osnovno", "Основно членство"], ["polno", "Мастер членство"]].map(([id, label]) => (
                <label key={id} className="flex items-center gap-2">
                  <input type="radio" name="audience" checked={mailForm.audience === id} onChange={() => setMailForm({ ...mailForm, audience: id })} />
                  {label}
                </label>
              ))}
            </div>
            <Field label="Наслов">
              <input className={inputClass} value={mailForm.subject} onChange={(event) => setMailForm({ ...mailForm, subject: event.target.value })} required />
            </Field>
            <Field label="Порака">
              <textarea className="w-full rounded-md border bg-card px-3 py-2 text-sm" rows={5} value={mailForm.message} onChange={(event) => setMailForm({ ...mailForm, message: event.target.value })} required />
            </Field>
            {files.length > 0 && (
              <div>
                <span className="mb-1 block text-sm font-bold text-brand-deep">Прилози во записот</span>
                {files.map((file) => (
                  <label key={file.id} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={mailForm.attachmentIds.includes(file.id)}
                      onChange={(event) => {
                        const attachmentIds = event.target.checked
                          ? [...mailForm.attachmentIds, file.id]
                          : mailForm.attachmentIds.filter((item) => item !== file.id);
                        setMailForm({ ...mailForm, attachmentIds });
                      }}
                    />
                    {file.name}
                  </label>
                ))}
              </div>
            )}
            <Button type="submit">Испрати порака</Button>
          </form>
          <section className="panel">
            <h2 className="section-heading">Испратени</h2>
            {messages.length === 0 && <p className="text-sm text-muted-foreground">Сè уште нема испратени пораки.</p>}
            <div className="added-list divide-y">
              {messages.map((item) => (
                <article key={item.id} className="py-3">
                  <b className="text-brand-deep">{item.subject}</b>
                  <p className="text-sm text-muted-foreground">{item.to.map((person) => person.email).join(", ")}</p>
                  <p className="mt-1 text-sm">{item.message}</p>
                </article>
              ))}
            </div>
          </section>
        </div>
      )}
    </>
  );
}
