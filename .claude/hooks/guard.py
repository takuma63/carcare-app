#!/usr/bin/env python3
"""
Claude Code の安全装置（2026-11-20 追加）

  pre  … Bash を実行する前（PreToolUse）
         ・秘密ファイル（.env / *.p8 / google-services.json など）を
           git に入れようとしたら止める（deny）
         ・秘密ファイルの中身を cat などで表示しようとしたら止める（deny）
         ・EAS のビルド/提出/OTA の前に必ず確認を挟む（ask）
         ・本番デプロイは、ユーザーの最新の発言が「デプロイして」なら確認なしで通す。
           それ以外は確認を挟む（2026-12-02 ユーザーの指示）
         ・本番DBの接続口を開けた/閉じたを記録する（stop で使う）
  stop … 応答を終える時（Stop）
         ・本番DBの接続口（DevClient）が開いたままなら、閉じるまで終わらせない

設定：このリポジトリの .claude/settings.json の hooks（クラウド・別PCでも効く）。\n原本は ~/.claude/hooks/guard.py（このMac）。直したら3リポジトリ（予約システム・アプリ・HP）にも写す。
"""
import json, os, re, shlex, subprocess, sys

STATE_DIR = os.path.expanduser("~/.claude/state/guard")

# ---------- 秘密ファイルの判定 ----------
SAFE_ENV = {".env.example", ".env.sample", ".env.template"}
SECRET_NAMES = {"google-services.json", "googleservice-info.plist", "google-play-key.json",
                "credentials.json", "local.settings.json"}
SECRET_SUFFIX = (".p8", ".p12", ".pem", ".keystore", ".jks", ".mobileprovision")


def is_secret(path):
    b = os.path.basename(path.strip().strip("'\"")).lower()
    if not b:
        return False
    if b in SAFE_ENV:
        return False
    if b == ".env" or b.startswith(".env."):
        return True
    if b in SECRET_NAMES or b.endswith(SECRET_SUFFIX):
        return True
    if "service-account" in b and b.endswith(".json"):
        return True
    if b.startswith("authkey_") and b.endswith(".p8"):
        return True
    return False


def tokens(cmd):
    try:
        return shlex.split(cmd, posix=True)
    except ValueError:
        return cmd.split()


def out(decision, reason):
    print(json.dumps({"hookSpecificOutput": {
        "hookEventName": "PreToolUse",
        "permissionDecision": decision,
        "permissionDecisionReason": reason}}, ensure_ascii=False))
    sys.exit(0)


def git_dir(cmd, cwd):
    """コマンドが git を動かすディレクトリ（cd X && git … / git -C X …）"""
    m = re.search(r"git\s+-C\s+(\"[^\"]+\"|'[^']+'|\S+)", cmd)
    if m:
        p = m.group(1).strip("'\"")
    else:
        m = re.search(r"(?:^|[;&|]\s*)cd\s+(\"[^\"]+\"|'[^']+'|[^\s;&|]+)", cmd)
        p = m.group(1).strip("'\"") if m else cwd
    p = os.path.expanduser(p)
    return p if os.path.isabs(p) else os.path.join(cwd, p)


def git_lines(d, args):
    try:
        r = subprocess.run(["git", "-C", d] + args, capture_output=True, text=True, timeout=15)
        return [l.strip() for l in r.stdout.splitlines() if l.strip()]
    except Exception:
        return []


def pre(data):
    if data.get("tool_name") != "Bash":
        return
    cmd = (data.get("tool_input") or {}).get("command") or ""
    cwd = data.get("cwd") or os.getcwd()
    toks = tokens(cmd)
    sid = data.get("session_id") or "unknown"

    # --- 本番DBの接続口の開け閉めを記録 ---
    os.makedirs(STATE_DIR, exist_ok=True)
    marker = os.path.join(STATE_DIR, "db-open-" + sid)
    if "allow-my-ip.sh" in cmd or re.search(r"firewall-rule\s+create", cmd):
        open(marker, "w").close()

    # --- 秘密ファイルの中身を表示しない ---
    #     区切り（; & | 改行）ごとに見る。ヒアドキュメントの本文は対象外（.gitignore への追記などを止めない）
    readers = {"cat", "head", "tail", "less", "more", "bat", "strings", "xxd", "base64", "od", "nl", "source", "."}
    body = cmd.split("<<", 1)[0]
    for seg in re.split(r"[;&|\n]+", body):
        st = [t for t in tokens(seg) if not re.match(r"^[A-Za-z_][A-Za-z0-9_]*=", t)]
        if not st:
            continue
        verb = os.path.basename(st[0])
        if verb in readers and any(is_secret(t) for t in st[1:]):
            out("deny", "秘密ファイル（.env・鍵など）の中身は表示しません。本番の値は Azure の設定から読んでください。")
        if verb in ("grep", "rg", "egrep") and any(is_secret(t) for t in st[1:]) \
                and not any(re.match(r"^-[a-zA-Z]*[lcq]", t) for t in st[1:]):
            out("deny", "秘密ファイルの中身を grep で表示しません（-l / -c / -q なら可）。")

    # --- 秘密ファイルを git に入れない ---
    if re.search(r"\bgit\b", cmd) and re.search(r"\b(add|commit|stage)\b", cmd):
        d = git_dir(cmd, cwd)
        hits = set()
        if re.search(r"\bgit\b[^;&|]*\b(add|stage)\b", cmd):
            hits |= {t for t in toks if is_secret(t)}                                   # git add .env（-f も含む）
            for l in git_lines(d, ["add", "-A", "--dry-run"]):                          # git add -A / . で混ざるもの
                m = re.match(r"add '(.+)'", l)
                if m and is_secret(m.group(1)):
                    hits.add(m.group(1))
        if re.search(r"\bgit\b[^;&|]*\bcommit\b", cmd):
            hits |= {f for f in git_lines(d, ["diff", "--cached", "--name-only"]) if is_secret(f)}
            if re.search(r"\bcommit\b[^;&|]*\s-[a-zA-Z]*a", cmd):                       # commit -a / -am
                hits |= {f for f in git_lines(d, ["diff", "--name-only"]) if is_secret(f)}
        if hits:
            out("deny", "秘密ファイルを git に入れようとしています：" + "、".join(sorted(hits))
                + "。.gitignore に加えるか、git rm --cached で外してください。")

    # --- 本番に出る操作 ---
    # ★ 2026-12-02 ユーザーの指示：「いちいち聞かないで自動で」。
    #   build:view / build:list / submission の確認など「見るだけ」は止めない（後ろが : の時は対象外）。
    #   ビルド・提出・OTA も、最新の発言に「ビルドして」「提出して」などがあれば確認なしで通す（デプロイと同じ形）。
    if re.search(r"\beas(-cli)?(@[\w.-]+)?\s+(build|submit|update)(?=\s|$|[;&|])", cmd):
        said = last_user_words(data.get("transcript_path"))
        if said is not None and build_ok(said):
            out("allow", "ユーザーの最新の指示「" + said.strip()[:40] + "」で EAS のビルド／提出を進めます。")
        out("ask", "EAS のビルド／提出／OTA更新です。ユーザーの最新の発言に「ビルドして」「提出して」が見つからないため確認します。")
    is_deploy = re.search(r"static-web-apps-cli[^;&|]*\bdeploy\b|\bswa\s+deploy\b", cmd) \
        or re.search(r"\bnetlify\s+deploy\b[^;&|]*--prod", cmd)
    if is_deploy:
        # ★ 2026-12-02 ユーザーの指示：「デプロイして」と言ったら、そのまま完了まで進める（確認を挟まない）。
        #   ユーザーの最新の発言（メッセージ、または選択肢の回答）に「デプロイして」があれば通す。無ければ確認。
        said = last_user_words(data.get("transcript_path"))
        if said is not None and deploy_ok(said):
            out("allow", "ユーザーの最新の指示「" + said.strip()[:40] + "」で本番デプロイを進めます。")
        out("ask", "本番デプロイです。ユーザーの最新の発言に「デプロイして」が見つからないため確認します。")


# ---------- 「デプロイして」の判定 ----------
DEPLOY_YES = re.compile(r"デプロイ.{0,6}(して|お願い|おねがい|頼|たの|進めて|やって|よろしく|ok|OK|ＯＫ|いいよ|おっけ|オッケ)")
DEPLOY_NO = re.compile(r"しない|しなくて|まだ|待って|まって|やめ|止めて|ストップ|手前|前まで|と言ったら|といったら|って言ったら|と言われたら|聞いて|確認して")


def deploy_ok(text):
    return bool(DEPLOY_YES.search(text)) and not DEPLOY_NO.search(text)


# 「ビルドして」「提出して」「アップデート出して」の判定（否定・保留は DEPLOY_NO と同じ）
BUILD_YES = re.compile(r"(ビルド|提出|審査|OTA|アプデ|アップデート).{0,6}(して|出して|お願い|おねがい|頼|たの|進めて|やって|よろしく|ok|OK|ＯＫ|いいよ|おっけ|オッケ)")


def build_ok(text):
    return bool(BUILD_YES.search(text)) and not DEPLOY_NO.search(text)


def last_user_words(path):
    """会話の記録（JSONL）を後ろから読み、ユーザー本人の最新の発言を返す。
    ・ふつうのメッセージ（システムが差し込む <system-reminder> は除く）
    ・AskUserQuestion への回答（"質問"="回答" の回答部分）
    ツールの結果（ファイルの中身など）は発言として扱わない。読めなければ None。"""
    if not path or not os.path.exists(path):
        return None
    try:
        size = os.path.getsize(path)
        with open(path, "rb") as f:
            f.seek(max(0, size - 4 * 1024 * 1024))   # 記録は大きいので末尾 4MB だけ読む
            lines = f.read().decode("utf-8", "ignore").splitlines()
    except Exception:
        return None
    entries = []
    for l in lines:
        try:
            entries.append(json.loads(l))
        except Exception:
            continue
    ask_ids = set()
    for e in entries:
        if e.get("type") == "assistant":
            for b in (e.get("message") or {}).get("content") or []:
                if isinstance(b, dict) and b.get("type") == "tool_use" and b.get("name") == "AskUserQuestion":
                    ask_ids.add(b.get("id"))
    for e in reversed(entries):
        if e.get("type") != "user" or e.get("isMeta"):
            continue
        content = (e.get("message") or {}).get("content")
        blocks = [{"type": "text", "text": content}] if isinstance(content, str) else (content or [])
        texts, answered = [], None
        for b in blocks:
            if not isinstance(b, dict):
                continue
            if b.get("type") == "text":
                t = re.sub(r"<system-reminder>.*?</system-reminder>", "", b.get("text") or "", flags=re.S).strip()
                if t and not t.startswith("[Request interrupted") and not t.startswith("[Image"):
                    texts.append(t)
            elif b.get("type") == "tool_result" and b.get("tool_use_id") in ask_ids:
                c = b.get("content")
                s = c if isinstance(c, str) else " ".join(x.get("text", "") for x in (c or []) if isinstance(x, dict))
                answers = re.findall(r'"="([^"]*)"', s)
                if answers:
                    answered = " ".join(answers)
        if answered is not None:
            return answered
        if texts:
            return "\n".join(texts)
    return None


def stop(data):
    sid = data.get("session_id") or "unknown"
    marker = os.path.join(STATE_DIR, "db-open-" + sid)
    if not os.path.exists(marker):
        return
    try:
        r = subprocess.run(["az", "postgres", "flexible-server", "firewall-rule", "list",
                            "-g", "rg-carcare", "--server-name", "carcare-db-prod",
                            "--query", "[?name=='DevClient'].name", "-o", "tsv"],
                           capture_output=True, text=True, timeout=60)
    except Exception:
        return
    if r.returncode != 0:
        return
    if "DevClient" not in r.stdout:
        os.remove(marker)
        return
    msg = ("本番DBの接続口（DevClient）が開いたままです。"
           "az postgres flexible-server firewall-rule delete -g rg-carcare "
           "--server-name carcare-db-prod --name DevClient --yes で閉じてください。")
    if data.get("stop_hook_active"):
        print(json.dumps({"systemMessage": "⚠ " + msg}, ensure_ascii=False))
    else:
        print(json.dumps({"decision": "block", "reason": msg}, ensure_ascii=False))


def project_has_own_guard():
    """開いているプロジェクト（リポジトリ）に同じ安全装置が入っていれば、そちらに任せる（二重に動かさない）。
    2026-12-20：カーケアの3リポジトリに .claude/hooks/guard.py を入れた（クラウド・別PCでも効かせるため）。"""
    p = os.environ.get("CLAUDE_PROJECT_DIR") or ""
    g = os.path.join(p, ".claude", "hooks", "guard.py")
    try:
        return bool(p) and os.path.exists(g) and os.path.realpath(g) != os.path.realpath(__file__)
    except Exception:
        return False


if __name__ == "__main__":
    if os.environ.get("CARCARE_GUARD_ROLE") != "repo" and project_has_own_guard():
        sys.exit(0)
    try:
        data = json.load(sys.stdin)
    except Exception:
        sys.exit(0)
    (pre if sys.argv[1:] == ["pre"] else stop)(data)
