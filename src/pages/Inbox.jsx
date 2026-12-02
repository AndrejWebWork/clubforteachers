import { useEffect, useState } from "react";
import { Navigate } from "react-router-dom";
import { api } from "../api";
import { useApp } from "../compositor/AppCompositor";
import { RichText } from "../components/RichText";
import { PageHeader } from "../components/ui";

function when(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("mk-MK");
}

export default function Inbox() {
  const { signedIn, authReady, seeFeed } = useApp();
  const [messages, setMessages] = useState([]);
  const [error, setError] = useState("");
  const [openId, setOpenId] = useState("");

  useEffect(() => {
    if (!signedIn) return;
    api.inbox()
      .then((data) => setMessages(data.messages || []))
      .catch((reason) => setError(reason.message));
    seeFeed("mail").catch(() => {});
  }, [signedIn, seeFeed]);

  if (!authReady) return <section className="panel">Се проверува најавата...</section>;
  if (!signedIn) return <Navigate to="/najava" replace />;

  return (
    <>
      <PageHeader
        title="Пораки"
        description="Пораки од раководителот до членовите на Клубот."
      />
      {error && <p className="mb-4 text-sm font-semibold text-brand-urgent">{error}</p>}
      {!messages.length && !error && (
        <p className="text-sm text-muted-foreground">Сè уште немате пораки.</p>
      )}
      <div className="grid gap-3">
        {messages.map((item) => {
          const open = openId === item.id;
          return (
            <article key={item.id} className="panel">
              <button
                type="button"
                className="flex w-full items-start justify-between gap-3 text-left"
                onClick={() => setOpenId(open ? "" : item.id)}
              >
                <span>
                  <b className="block text-brand-deep">{item.subject}</b>
                  <small className="text-muted-foreground">{when(item.sentAt)}</small>
                </span>
                <span className="pill">{open ? "Сокриј" : "Отвори"}</span>
              </button>
              {open && (
                <div className="mt-4 border-t pt-4 text-sm leading-6">
                  <p className="whitespace-pre-wrap break-words"><RichText text={item.message} /></p>
                  {!!item.attachments?.length && (
                    <ul className="mt-3 grid gap-1">
                      {item.attachments.map((file) => (
                        <li key={`${item.id}-${file.name}`}>
                          {file.url ? (
                            <a className="font-bold text-primary underline" href={file.url} target="_blank" rel="noreferrer">
                              {file.name}
                            </a>
                          ) : (
                            <span>{file.name}</span>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </article>
          );
        })}
      </div>
    </>
  );
}
