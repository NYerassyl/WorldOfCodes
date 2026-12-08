import { t } from "../lib/i18n";
import { useRef, useState, type FormEvent } from "react";
import { useAuth, authErrorMessage } from "../lib/auth";
import { ApiError } from "../lib/api";
import AvatarFace from "./Avatar";
import { Icon } from "./UI";

type Notice = { tone: "ok" | "error"; text: string };

function profileErrorMessage(caught: unknown) {
  if (
    caught instanceof ApiError &&
    caught.code === "NICKNAME_CHANGE_PAYMENT_REQUIRED"
  ) {
    return t("This account already used its free nickname change. Paid changes are not available yet.");
  }
  return authErrorMessage(caught);
}

function NoticeLine({ notice }: { notice: Notice | null }) {
  if (!notice) return null;
  return (
    <div
      className={`result${notice.tone === "error" ? " error" : ""}`}
      role={notice.tone === "error" ? "alert" : "status"}
    >
      {notice.text}
    </div>
  );
}

function SignedOut() {
  const { status, error, login, register, logout, retry } = useAuth();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [nickname, setNickname] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  if (status === "loading") {
    return (
      <p className="muted" role="status">{t("Checking your session…")}</p>
    );
  }

  if (status === "unavailable") {
    return (
      <>
        <div className="result error" role="alert">
          {error ?? t("Cannot reach the WorldOfCodes server.")}
        </div>
        <div className="account-actions">
          <button className="btn" type="button" onClick={() => void retry()}>{t("Retry connection")}</button>
          <button
            className="btn secondary"
            type="button"
            onClick={() => void logout().catch(() => {})}
          >{t("Revoke session and sign out")}</button>
        </div>
      </>
    );
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      if (mode === "login") {
        await login({ email: email.trim(), password });
      } else {
        await register({
          email: email.trim(),
          password,
          nickname: nickname.trim(),
        });
      }
      setPassword("");
    } catch (caught) {
      setNotice({ tone: "error", text: authErrorMessage(caught) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {error && <div className="result error" role="alert">{error}</div>}
      <div className="account-tabs" role="group" aria-label={t("Account access")}>
        <button
          type="button"
          className={`account-tab${mode === "login" ? " active" : ""}`}
          aria-pressed={mode === "login"}
          onClick={() => {
            setMode("login");
            setNotice(null);
          }}
        >{t("Sign in")}</button>
        <button
          type="button"
          className={`account-tab${mode === "register" ? " active" : ""}`}
          aria-pressed={mode === "register"}
          onClick={() => {
            setMode("register");
            setNotice(null);
          }}
        >{t("Create account")}</button>
      </div>
      <p className="account-note">{t("An account keeps your nickname, level, XP and coins on the WorldOfCodes server. Python lessons, challenges and typing exercises sync with your account. Other language tracks are local practice without account rewards.")}</p>
      <form className="account-form" onSubmit={submit}>
        <label>{t("Email")}<input
            type="email"
            autoComplete="email"
            required
            maxLength={254}
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </label>
        <label>{t("Password")}<input
            type="password"
            autoComplete={
              mode === "login" ? "current-password" : "new-password"
            }
            required
            minLength={8}
            maxLength={128}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </label>
        {mode === "register" && (<label>
            {t("Username")}
            <input
              required
              minLength={3}
              maxLength={24}
              pattern="[a-z]+"
              autoComplete="username"
              value={nickname}
              onChange={(event) => setNickname(event.target.value)}
            />
            <small className="account-hint">{t("3–24 lowercase letters.")}</small>
          </label>)}
        <div className="account-actions">
          <button className="btn" type="submit" disabled={busy}>
            {busy ? mode === "login" ? t("Signing in…") : t("Creating account…") : mode === "login" ? t("Sign in") : t("Create account")}
            {!busy && <Icon name="arrow" />}
          </button>
        </div>
        <NoticeLine notice={notice} />
      </form>
    </>
  );
}

function SignedIn() {
  const { user, logout, updateProfile } = useAuth();
  const [handle,setHandle] = useState(user?.nickname ?? "");
  const [name,setName] = useState(user?.displayName ?? user?.nickname ?? "");
  const [bio,setBio] = useState(user?.bio ?? "");
  const [avatarUrl, setAvatarUrl] = useState(user?.avatarUrl ?? "");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const dialog=useRef<HTMLDialogElement>(null);
  if (!user) return null;

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      const next = await updateProfile({
        displayName:name.trim(), bio,
        ...(handle !== user?.nickname ? {nickname:handle} : {}),
        ...(avatarUrl === user?.avatarUrl ? {} : {avatarUrl: avatarUrl.trim() || null}),
      });
      dialog.current?.close();
      setName(next.displayName ?? next.nickname);
      setAvatarUrl(next.avatarUrl ?? "");
      setNotice({ tone: "ok", text: t("Your server profile has been updated.") });
    } catch (caught) {
      setNotice({ tone: "error", text: profileErrorMessage(caught) });
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    setBusy(true);
    try {
      await logout();
    } catch (caught) {
      setNotice({ tone: "error", text: authErrorMessage(caught) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="account-identity">
        <span className="account-avatar">
          <AvatarFace url={user.avatarUrl} name={user.nickname} />
        </span>
        <div>
          <strong>{user.nickname}</strong>
          <span>{user.email}</span>
        </div>
      </div>
      <dl className="account-facts">
        <div>
          <dt>{t("Level")}</dt>
          <dd>{user.level}</dd>
        </div>
        <div>
          <dt>{t("Server XP")}</dt>
          <dd>{user.xp}</dd>
        </div>
        <div>
          <dt>{t("Coins")}</dt>
          <dd>{user.coins}</dd>
        </div>
        {typeof user.completedLessons === "number" && (<div>
            <dt>{t("Lessons completed")}</dt>
            <dd>{user.completedLessons}</dd>
          </div>)}
      </dl>
      <div className="account-actions"><button className="btn" onClick={()=>{
        setHandle(user.nickname); setName(user.displayName ?? user.nickname); setBio(user.bio ?? ""); setAvatarUrl(user.avatarUrl ?? "");
        setNotice(null); dialog.current?.showModal();
      }}>{t("Edit profile")}</button><button className="btn secondary" disabled={busy} onClick={signOut}>{t("Sign out")}</button></div>
      <NoticeLine notice={notice?.tone === "ok" ? notice : null}/>
      <dialog ref={dialog} className="identity-editor" aria-labelledby="edit-title">
        <form onSubmit={save}>
          <header><h2 id="edit-title">{t("Edit profile")}</h2><button className="btn secondary" type="button" aria-label={t("Close editor")} onClick={()=>dialog.current?.close()}>×</button></header>
          <div className="edit-avatar"><span className="account-avatar"><AvatarFace url={avatarUrl || null} name={name || user.nickname}/></span><div><strong>{name || user.nickname}</strong><small>@{user.nickname}</small></div></div>
          <label>{t("Profile photo link")}<input type="url" pattern="https://.+" placeholder="https://example.com/photo.jpg" maxLength={512} value={avatarUrl.startsWith("data:")?"":avatarUrl} onChange={e=>setAvatarUrl(e.target.value)}/></label>
          {avatarUrl && <button type="button" className="remove-photo" onClick={()=>setAvatarUrl("")}>{t("Remove photo")}</button>}
          <label>{t("Username")}<input required maxLength={24} minLength={3} pattern={handle===user.nickname?undefined:"[a-z]+"} value={handle} onChange={e=>setHandle(e.target.value)}/><small>{t("3–24 lowercase letters.")}</small></label>
          <label>{t("Display name")}<input required maxLength={40} value={name} onChange={e=>setName(e.target.value)}/><small>{t("Change once every 14 days.")}</small></label>
          <label>{t("Bio")}<textarea rows={3} maxLength={300} value={bio} onChange={e=>setBio(e.target.value)}/><small>{bio.length}/300</small></label>
          <NoticeLine notice={notice?.tone === "error" ? notice : null}/>
          <footer><button className="btn secondary" type="button" onClick={()=>dialog.current?.close()}>{t("Cancel")}</button><button className="btn" disabled={busy}>{busy ? t("Saving…") : t("Save changes")}</button></footer>
        </form>
      </dialog>
    </>
  );
}

export default function AccountPanel() {
  const { status } = useAuth();
  return (
    <section className="panel account-panel" aria-labelledby="account-title">
      <div className="section-head">
        <h2 id="account-title">{t("Account")}</h2>
        <span className="tag">
          {status === "authenticated" ? t("SERVER SESSION") : "OPTIONAL"}
        </span>
      </div>
      {status === "authenticated" ? <SignedIn /> : <SignedOut />}
    </section>
  );
}
