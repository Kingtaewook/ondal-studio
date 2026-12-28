#!/usr/bin/env python3
"""data/status.json 의 '공개 저장소에서 읽어 온 부분'만 갱신한다.

- 공개 저장소의 최근 커밋 · 오늘 Actions 실행 집계 · 최근 실행
- 그 값에서 파생되는 작업 카드 문구(황금봉 스캔 횟수, 데이터 갱신 실패 수 등)
개인 정보·비공개 저장소 내용은 건드리지 않는다.
GITHUB_TOKEN(워크플로 기본 토큰)만 사용한다.
"""
import json
import os
import sys
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

KST = timezone(timedelta(hours=9))
ROOT = Path(__file__).resolve().parents[2]
STATUS = ROOT / "data" / "status.json"
OWNER = "Kingtaewook"
TOKEN = os.environ.get("GITHUB_TOKEN", "")
PUBLIC_KEYS = ["k-market", "kingtaewook.github.io", "morning-radar", "benefit-radar", "agent-room-site"]


def api(path):
    req = urllib.request.Request(
        "https://api.github.com" + path,
        headers={
            "Authorization": "Bearer " + TOKEN,
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "ondal-studio-status-refresh",
        },
    )
    with urllib.request.urlopen(req, timeout=40) as res:
        return json.loads(res.read().decode("utf-8"))


def kst(iso):
    return datetime.fromisoformat(iso.replace("Z", "+00:00")).astimezone(KST)


def kst_label(iso, fmt="%Y-%m-%d %H:%M"):
    return kst(iso).strftime(fmt) if iso else ""


def summarize(runs, since_utc):
    today = [r for r in runs if r.get("created_at", "") >= since_utc]
    total = {"total": len(today), "success": 0, "failure": 0, "cancelled": 0, "running": 0}
    by_name = {}
    for r in today:
        name = r.get("name", "")
        d = by_name.setdefault(name, {"total": 0, "success": 0, "failure": 0, "cancelled": 0, "running": 0})
        d["total"] += 1
        if r.get("status") != "completed":
            total["running"] += 1
            d["running"] += 1
        elif r.get("conclusion") == "success":
            total["success"] += 1
            d["success"] += 1
        elif r.get("conclusion") == "failure":
            total["failure"] += 1
            d["failure"] += 1
        else:
            total["cancelled"] += 1
            d["cancelled"] += 1
    return total, by_name


def refresh_repo(data, name):
    target = data["repoStatus"].get(name)
    if not target or target.get("private"):
        return None
    repo = api("/repos/%s/%s" % (OWNER, name))
    target["pushedAt"] = kst_label(repo.get("pushed_at"))
    commits = api("/repos/%s/%s/commits?per_page=1" % (OWNER, name))
    if isinstance(commits, list) and commits:
        c = commits[0]
        target["latestCommit"] = {
            "sha": c["sha"][:7],
            "message": c["commit"]["message"].split("\n")[0],
            "date": kst_label(c["commit"]["author"]["date"]),
            "url": c.get("html_url", ""),
        }
    runs = api("/repos/%s/%s/actions/runs?per_page=100" % (OWNER, name)).get("workflow_runs", [])
    now_kst = datetime.now(KST)
    since = now_kst.replace(hour=0, minute=0, second=0, microsecond=0).astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    today_runs, by_name = summarize(runs, since)
    target["todayRuns"] = today_runs
    target["todayByName"] = by_name
    if runs:
        lr = runs[0]
        target["latestRun"] = {
            "name": lr.get("name", ""),
            "status": lr.get("status", ""),
            "conclusion": lr.get("conclusion") or ("진행 중" if lr.get("status") != "completed" else ""),
            "updatedAt": kst_label(lr.get("updated_at"), "%m-%d %H:%M"),
            "url": lr.get("html_url", ""),
        }
    return target


def update_derived(data):
    rs = data.get("repoStatus", {})
    km = rs.get("k-market", {})
    km_by = km.get("todayByName", {})
    km_scan = km_by.get("⚡ 황금봉 고속 스캔 (장중 5분마다)", {})
    km_data = km_by.get("주가 데이터 자동 갱신", {})
    scan_ok = km_scan.get("success", 0)
    data_ok = km_data.get("success", 0)
    data_fail = km_data.get("failure", 0)
    km_c = km.get("latestCommit", {})
    km_run = km.get("latestRun", {})

    for t in data.get("tasks", []):
        if t["id"] == "km-golden-scan":
            t["updatedLabel"] = km_c.get("date") or t.get("updatedLabel", "")
            t["statusLabel"] = "오늘 성공 %d회" % scan_ok
            if len(t.get("steps", [])) >= 4:
                t["steps"][0] = "장중 5분 주기로 황금봉 신호를 스캔합니다 — 오늘 성공 %d회 확인" % scan_ok
                t["steps"][2] = "최근 스캔 결과를 저장소에 반영했습니다 (%s · %s)" % (km_c.get("sha", "-"), km_c.get("date", "-"))
            for l in t.get("links", []):
                if l.get("label") == "실행 기록 보기" and km_run.get("url"):
                    l["url"] = km_run["url"]
                if l.get("label") == "최근 스캔 커밋" and km_c.get("url"):
                    l["url"] = km_c["url"]
        elif t["id"] == "km-data-retry":
            t["title"] = "주가 데이터 갱신 실패 %d건 — 원인 확인 부탁" % data_fail
            t["summary"] = ("오늘 '주가 데이터 자동 갱신'이 %d번 실패했습니다. 다음 정기 실행이 자동으로 다시 시도하지만, 같은 원인이 반복되는지 확인이 필요합니다." % data_fail) if data_fail else "오늘 '주가 데이터 자동 갱신'이 모두 성공했습니다. 실패가 다시 생기면 여기서 알려 드립니다."
            t["statusLabel"] = "확인 대기" if data_fail else "정상"
            if t.get("steps"):
                t["steps"][0] = ("오늘 '주가 데이터 자동 갱신' 집계 — 성공 %d · 실패 %d · 취소 %d · 진행 중 %d"
                                 % (data_ok, data_fail, km_data.get("cancelled", 0), km_data.get("running", 0)))
                t["steps"][1] = "같은 시간대 중복 실행은 자동 취소(%d건)되어 5분 스캔에는 영향이 없습니다" % km_data.get("cancelled", 0)
                t["steps"][2] = ("실패 %d건의 오류 메시지를 아직 보지 못했습니다 — 실행 기록에서 확인이 필요합니다" % data_fail) if data_fail else "실패 없이 지나갔습니다 — 다음 정기 실행도 같은 흐름으로 돕니다"
        elif t["id"] == "hub-morning":
            c = rs.get("morning-radar", {}).get("latestCommit", {})
            if c.get("message"):
                t["updatedLabel"] = c.get("date", t.get("updatedLabel", ""))
                if len(t.get("steps", [])) >= 3:
                    t["steps"][1] = "오늘 수집 결과를 저장소에 반영 (%s · %s)" % (c.get("sha", "-"), c.get("date", "-"))
        elif t["id"] == "hub-benefit":
            c = rs.get("benefit-radar", {}).get("latestCommit", {})
            if c.get("message"):
                t["updatedLabel"] = c.get("date", t.get("updatedLabel", ""))
                if len(t.get("steps", [])) >= 3:
                    t["steps"][1] = "수집 결과를 저장소에 반영 (%s · %s)" % (c.get("sha", "-"), c.get("date", "-"))

    # 오늘 전체 Actions 집계 (공개 저장소만)
    agg = {"total": 0, "success": 0, "failure": 0, "cancelled": 0, "running": 0}
    for key in PUBLIC_KEYS:
        t = rs.get(key, {}).get("todayRuns")
        if t:
            for k in agg:
                agg[k] += t.get(k, 0)
    done = agg["success"] + agg["failure"] + agg["cancelled"]
    rate = round(100 * agg["success"] / done) if done else 0
    for l in data.get("limits", []):
        if l.get("id") == "actions":
            l["value"] = rate
            l["state"] = "ok" if agg["failure"] == 0 else "warn"
            l["text"] = "오늘 %d회 · 성공 %d · 실패 %d" % (agg["total"], agg["success"], agg["failure"])
        elif l.get("id") == "collect":
            ok = bool(rs.get("morning-radar", {}).get("latestCommit")) and bool(rs.get("benefit-radar", {}).get("latestCommit"))
            l["value"] = 100 if ok else 50
            l["state"] = "ok" if ok else "warn"
            l["text"] = "아침·혜택 레이더 오늘 성공" if ok else "확인 필요"

    for r in data.get("routines", []):
        if r.get("name", "").startswith("황금봉 고속 스캔"):
            r["state"] = "ok" if scan_ok else "warn"
            r["text"] = "오늘 성공 %d회 · 최근 %s" % (scan_ok, km_run.get("updatedAt", "-"))
        elif r.get("name") == "아침 레이더 수집":
            c = rs.get("morning-radar", {}).get("latestCommit", {})
            r["state"] = "ok" if c else "warn"
            r["text"] = ("%s 반영" % c.get("date")) if c else "확인 필요"
        elif r.get("name") == "혜택 레이더 수집":
            c = rs.get("benefit-radar", {}).get("latestCommit", {})
            r["state"] = "ok" if c else "warn"
            r["text"] = ("%s 반영" % c.get("date")) if c else "확인 필요"

    today = data.setdefault("today", {})
    today["actionsTotal"] = agg["total"]
    today["actionsSuccess"] = agg["success"]
    today["actionsFailure"] = agg["failure"]


def main():
    if not TOKEN:
        print("GITHUB_TOKEN 이 없습니다.", file=sys.stderr)
        return 1
    data = json.loads(STATUS.read_text(encoding="utf-8"))
    for name in PUBLIC_KEYS:
        try:
            refresh_repo(data, name)
        except (urllib.error.URLError, urllib.error.HTTPError, KeyError, ValueError) as e:
            print("[warn] %s: %s" % (name, e), file=sys.stderr)
    update_derived(data)
    now = datetime.now(KST)
    data["generatedAt"] = now.isoformat(timespec="seconds")
    data["generatedLabel"] = now.strftime("%Y-%m-%d %H:%M")
    STATUS.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print("status refreshed:", data["generatedLabel"])
    return 0


if __name__ == "__main__":
    sys.exit(main())
