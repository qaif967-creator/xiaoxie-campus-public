/* Campus Agent · 前端（原生 JS，无构建） */
(function () {
  'use strict';

  const view = document.getElementById('view');
  const state = { tab: 'today', studySub: 'schedule', week: null };

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]
  ));

  async function api(path, opts) {
    const r = await fetch(path, opts);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }

  // 学分数字格式化：16.50 -> 16.5，3.00 -> 3，0.25 -> 0.25
  function cr(v) {
    if (v == null) return '0';
    return String(Math.round(Number(v) * 100) / 100);
  }

  function hoursText(h) {
    if (h == null) return '';
    if (h < 0) return '已过期';
    if (h < 1) return Math.round(h * 60) + ' 分钟';
    if (h < 48) return Math.round(h) + ' 小时';
    return Math.round(h / 24) + ' 天';
  }

  function sec(title, aside, body, withMark) {
    return `<section class="sec">
      <div class="sec-h">${withMark === false ? '' : '<span class="mark"></span>'}
        <h2>${esc(title)}</h2>${aside ? `<span class="aside">${aside}</span>` : ''}</div>
      ${body}</section>`;
  }

  /* ------------------------------------------------ 今日 */
  async function viewToday() {
    const d = await api('/api/home');
    const t = d.today_courses || [];
    const tm = d.tomorrow_courses || [];
    let out = `<div class="view">`;

    const sub = t.length
      ? `下一节 ${esc(t[0].course)} · ${esc(t[0].room || '')}`
      : (tm.length ? `明天 ${tm.length} 节课 · 第一节 ${esc(tm[0].course)}` : '接下来几天没有排课');

    out += `<div class="hero">
      <div class="who">${esc(d.student.college)} · ${esc(d.student.major)} ${esc(d.student.grade)} 级
        ${d.student.is_demo ? '<span class="badge demo">演示数据</span>' : ''}</div>
      <div class="big">${t.length ? `今天有 <em>${t.length}</em> 节课` : '今天没有课'}</div>
      <div class="sub">${sub} · 第 ${d.week} 周</div>
    </div>`;

    // 今日 / 明日课程
    const list = t.length ? t : tm;
    if (list.length) {
      const title = t.length ? '今日课程' : '明日课程';
      out += sec(title, '', `<div class="tl">` + list.map((s) => `
        <div class="slot">
          <div class="when"><b>${esc(s.period_start)}-${esc(s.period_end)} 节</b>${esc(s.campus || '')}</div>
          <div class="course">
            <div class="name">${esc(s.course)}</div>
            <div class="meta">${esc(s.room || '')} · ${esc(s.teacher || '')} · ${esc(s.category || '')}</div>
          </div>
        </div>`).join('') + `</div>`);
    }

    // 临期
    const ddls = (d.ddl || []).slice(0, 3);
    if (ddls.length) {
      out += sec('临期 · 待办', `<span class="muted">共 ${d.ddl.length} 件</span>`,
        `<div class="gap">` + ddls.map((x) => `
          <div class="ddl ${x.level}">
            <div class="bar"></div>
            <div class="body"><div class="t">${esc(x.title)}</div>
              <div class="d">${esc(x.due_label)}</div></div>
            <div class="left">${hoursText(x.hours_left)}</div>
          </div>`).join('') + `</div>`);
    }

    // 学业进度
    if (d.progress && d.progress.has_plan) {
      const p = d.progress;
      const earned = (p.official && p.official.earned_in_plan != null) ? p.official.earned_in_plan : p.total_passed;
      const pct = Math.min(100, Math.round(earned / p.total_required * 100));
      const stillShort = p.total_gap > p.total_in_progress;
      out += sec('学业进度', `毕业要求 ${cr(p.total_required)} 学分`,
        `<div class="card pad">
          <div style="display:flex;align-items:baseline;justify-content:space-between">
            <div class="big-number">${cr(earned)}<small>/ ${cr(p.total_required)} 学分</small></div>
            <div class="muted">还差 ${cr(p.total_gap)} 学分</div>
          </div>
          <div class="meter" style="margin-top:10px"><i class="${stillShort ? 'gap' : ''}" style="width:${pct}%"></i></div>
          <div class="muted" style="margin-top:6px">${p.total_in_progress ? `本学期在修 ${cr(p.total_in_progress)} 学分 · ` : ''}按 ${p.grade} 级${esc(p.major)}培养方案${p.is_demo_plan ? '（演示）' : '（官方口径）'}</div>
          <div style="margin-top:10px"><button type="button" class="golink" data-nav-go="progress">查看还差哪几门课 →</button></div>
        </div>`);
    }

    // 近期考试
    if (d.exams && d.exams.length) {
      out += sec('近期考试', '',
        `<div class="card pad">` + d.exams.map((e) => `
          <div class="row"><div><b>${esc(e.course_name)}</b><div class="muted">${esc(e.room || '')}</div></div>
          <div class="v">${esc(e.date_label)}<div class="muted">${e.days_left} 天后</div></div></div>`).join('') + `</div>`);
    }

    // 通知
    if (d.notices && d.notices.length) {
      out += sec('校园通知', '', `<div>` + d.notices.map((n) => `
        <div class="notice"><div class="t">${esc(n.title)}</div>
          <div class="m">${esc(n.source || '')} · ${esc(n.published || '')}</div></div>`).join('') + `</div>`);
    }
    out += `</div>`;
    return out;
  }

  /* ------------------------------------------------ 学业 */
  async function viewStudy() {
    const seg = `<div class="view">
      <div class="seg" role="tablist">
        ${[['schedule', '课表'], ['grades', '成绩'], ['progress', '学分 · 毕业']].map(([k, n]) =>
        `<button type="button" data-sub="${k}" class="${state.studySub === k ? 'on' : ''}">${n}</button>`).join('')}
      </div>`;
    let body = '';
    if (state.studySub === 'schedule') body = await studySchedule();
    else if (state.studySub === 'grades') body = await studyGrades();
    else body = await studyProgress();
    return seg + body + `</div>`;
  }

  async function studySchedule() {
    const q = state.week ? `?week=${state.week}` : '';
    const d = await api('/api/schedule' + q);
    if (!d.days || !d.days.length) return `<div class="empty">还没有课表数据。</div>`;
    let out = `<div class="weekbar">
      <button type="button" class="nav" data-week="${d.week - 1}" ${d.week <= 1 ? 'disabled' : ''} aria-label="上一周">‹</button>
      <div><div class="wk">第 ${d.week} 周</div><div class="rng">${esc(d.term_label || '')} 学期 · ${esc(d.term)}</div></div>
      <button type="button" class="nav" style="margin-left:auto" data-week="${d.week + 1}" ${d.week >= d.total_weeks ? 'disabled' : ''} aria-label="下一周">›</button>
    </div>`;
    for (const day of d.days) {
      if (!day.sessions.length) continue;
      out += `<div class="day ${day.is_today ? 'today' : ''}">
        <div class="day-h"><span class="d">${esc(day.label)}</span>
          <span class="n">${esc(day.md)}</span>${day.is_today ? '<span class="today-tag">今天</span>' : ''}</div>
        <div class="tl">` + day.sessions.map((s) => `
          <div class="slot">
            <div class="when"><b>${s.period_start}-${s.period_end} 节</b>${esc(s.weeks)}</div>
            <div class="course ${s.category === '选修' ? 'soft' : ''}">
              <div class="name">${esc(s.course)}</div>
              <div class="meta">${esc(s.room || '')} · ${esc(s.teacher || '')} · ${s.credits} 学分</div>
            </div>
          </div>`).join('') + `</div></div>`;
    }
    const empty = d.days.every((x) => !x.sessions.length);
    if (empty) out += `<div class="empty">这一周没有排课。</div>`;
    return out;
  }

  async function studyGrades() {
    const d = await api('/api/grades');
    const g = d.gpa;
    const rows = d.rows || [];
    const hasOff = g.official_gpa != null;
    let out = `<div class="card pad" style="margin-top:14px">
      <div style="display:flex;align-items:baseline;justify-content:space-between;gap:8px;flex-wrap:wrap">
        <div><div class="big-number">${hasOff ? g.official_gpa : (g.gpa == null ? '—' : g.gpa)}<small>${hasOff ? '官方全程 GPA' : '平均绩点'}</small></div></div>
        ${hasOff ? `<div class="muted" style="font-size:12px;text-align:right">按成绩表加权估算 ${g.gpa}</div>` : ''}
      </div>
      <div class="muted" style="margin-top:6px;font-size:12px">${esc(g.scale || '')}</div>
      <div class="muted" style="margin-top:6px">成绩记录 ${rows.length} 条（含补考/重修）${d.failed.length ? ' · 当前未通过 ' + d.failed.length + ' 门' : ''}</div>
    </div>`;

    if (d.failed && d.failed.length) {
      out += sec('未通过', '', `<div class="card pad">` + d.failed.map((f) => `
        <div class="grow fail"><span>${esc(f.name)}</span><span class="c">${esc(f.term)}</span>
          <span class="c">${f.credits} 学分</span><span class="score">${esc(f.attempts || (f.score == null ? f.score_text : f.score))}</span></div>`).join('') + `</div>`);
    }

    // 按学期倒序分组
    const terms = [...new Set(rows.map((r) => r.term))].sort().reverse();
    for (const term of terms) {
      const items = rows.filter((r) => r.term === term);
      const tg = (g.by_term || []).find((x) => x.term === term);
      out += sec(term, tg && tg.gpa != null ? `绩点 ${tg.gpa}` : '',
        `<div class="card pad">` + items.map((r) => `
          <div class="grow ${r.is_passed ? '' : 'fail'}">
            <span>${esc(r.name)}${r.exam_type && r.exam_type !== '初修' ? ` <span class="tag">${esc(r.exam_type)}</span>` : ''}</span>
            <span class="c">${r.credits} 学分</span>
            <span class="c">${r.gpa == null ? '' : r.gpa.toFixed(1)}</span>
            <span class="score">${esc(r.score == null ? r.score_text : r.score)}</span>
          </div>`).join('') + `</div>`, false);
    }
    return out;
  }

  async function studyProgress() {
    const p = await api('/api/progress');
    if (!p.has_plan) return `<div class="empty">还没有这一届的培养方案数据。</div>`;
    const off = p.official || {};
    const earned = off.earned_in_plan != null ? off.earned_in_plan : p.total_passed;
    const pct = Math.min(100, Math.round(earned / p.total_required * 100));
    let out = `<div class="card pad" style="margin-top:14px">
      <div class="big-number">${cr(earned)}<small>/ ${cr(p.total_required)} 学分（计划内已获）</small></div>
      <div class="meter" style="margin-top:10px"><i class="${p.total_gap ? 'gap' : ''}" style="width:${pct}%"></i></div>
      <div class="muted" style="margin-top:6px">按模块逐项还差 <b>${cr(p.total_gap)}</b> 学分${p.total_in_progress ? ` · 本学期在修 ${cr(p.total_in_progress)}` : ''}</div>
      ${off.net_diff != null && off.missing_by_module_sum != null && Math.abs(off.net_diff - off.missing_by_module_sum) > 0.005
        ? `<div class="muted" style="margin-top:6px;font-size:12px">为什么不是 ${cr(p.total_required)} − ${cr(earned)} = ${cr(off.net_diff)}？多修的 ${cr(off.missing_by_module_sum - off.net_diff)} 学分（如专业选修超修）不能抵必修模块的缺口。</div>`
        : ''}
      ${off.plan_courses_total ? `<div class="muted" style="margin-top:8px;font-size:12px;border-top:1px solid var(--line);padding-top:8px">
        计划课程 ${esc(off.plan_courses_total)} 门：通过 ${esc(off.plan_courses_passed)} · 未通过 ${esc(off.plan_courses_failed)} · 未修 ${esc(off.plan_courses_untaken)} · 在读 ${esc(off.plan_courses_doing)}${off.outside_plan_passed ? `；另有计划外通过 ${esc(off.outside_plan_passed)} 门` : ''}</div>` : ''}
    </div>`;

    const mods = p.modules.map((m) => {
      const w = Math.min(100, Math.round(m.passed / m.required * 100));
      const add = Math.min(100 - w, Math.round(m.in_progress / m.required * 100));
      const cls = m.status === 'met' ? 'ok' : (m.status === 'projected' ? '' : 'gap');
      return `<div class="mod">
        <span class="n">${esc(m.module)}</span>
        <span class="mid"><span class="meter"><i class="${cls}" style="width:${w}%"></i>${
          add > 0 ? `<i style="position:absolute;left:${w}%;top:0;width:${add}%;background:repeating-linear-gradient(90deg,var(--navy) 0 4px,transparent 4px 7px);opacity:.4"></i>` : ''
        }</span></span>
        <span class="v"${m.matches_official === false ? ' style="color:var(--seal)"' : ''}>${cr(m.passed)}/${cr(m.required)}${m.gap ? ` · 差 ${cr(m.gap)}` : ''}</span>
      </div>`;
    }).join('');
    out += sec('各模块完成情况', '与学校学业情况核对', `<div class="card pad">${mods}` +
      (p.modules.some((m) => m.matches_official === false)
        ? `<p class="muted" style="margin:8px 0 0;font-size:12px">标红项与学校公布的获得学分不一致，请以学校公布为准。</p>` : '') + `</div>`);

    // 具体待修课程（来自学业情况明细）
    const todos = p.plan_todos || [];
    if (todos.length) {
      const groups = [
        ['未过', '未通过 · 需重修或补考', true],
        ['在修', '本学期正在修读', false],
        ['未修', '尚未修读', false],
      ];
      for (const [key, title, isUrgent] of groups) {
        const list = todos.filter((t) => t.status === key);
        if (!list.length) continue;
        const rowsHtml = list.map((t) => `<div class="grow">
            <span>${esc(t.name)}<div class="muted" style="font-size:12px">${esc(t.module)} · 建议 ${esc(t.suggested_year || '—')}${t.score ? ' · 成绩 ' + esc(t.score) : ''}</div></span>
            <span class="c">${cr(t.credits)} 学分</span>
            ${isUrgent ? `<span class="score">${esc(t.score || '未过')}</span>` : `<span class="tag">${esc(key)}</span>`}
          </div>`).join('');
        out += sec(`${title}（${list.length}）`, '', `<div class="card pad">${rowsHtml}</div>`);
      }
    }

    if (p.other_passed) {
      const tsGap = (p.modules.find((m) => m.module === '通识必修课') || {}).gap || 0;
      const listHtml = (p.other_courses || []).map((t) => `<div class="grow">
        <span>${esc(t.name)}</span><span class="score">${esc(t.score || '—')}</span></div>`).join('');
      out += sec('其他课程（计划外）', `${cr(p.other_passed)} 学分`, `<div class="card pad">${listHtml}</div>` +
        `<div class="quote" style="margin-top:8px">${tsGap > 0
          ? `⚑ <b>建议去学院确认「课程替代」</b>：以上 ${cr(p.other_passed)} 学分的体育课被学校归入「其他课程」，而计划内「体育（1）~（4）」显示未修（通识必修还差 ${cr(tsGap)} 学分）。若学院同意课程替代认定，这部分缺口可直接补齐；未认定前请按未获得学分对待。`
          : '这些课程在培养方案 7 个模块之外修读，是否可抵入模块要求需以学院教务认定为准。'}<span class="src">来源：教务「学生学业情况查询」</span></div>`);
    }

    // 还需要关注：模块层面
    const gaps = p.modules.filter((m) => m.status !== 'met');
    if (gaps.length) {
      out += sec('模块缺口汇总', '', `<div class="gap">` + gaps.map((m) => `
        <div class="quote">${esc(m.module)}：已获 ${cr(m.passed)} / ${cr(m.required)} 学分，差 <b>${cr(m.gap)}</b> 学分${
          m.in_progress ? `；本学期在修 ${cr(m.in_progress)} 学分` : ''
        }<span class="src">${esc(m.note || '')}</span></div>`).join('') + `</div>`);
    }
    out += `<p class="muted" style="margin:14px 0 0">${esc(p.note || '')}</p>`;
    return out;
  }

  /* ------------------------------------------------ 服务 */
  async function viewService() {
    const [svc, docs] = await Promise.all([api('/api/services'), api('/api/kb/stats')]);
    let out = `<div class="view">
      <section class="sec">
        <div class="sec-h"><span class="mark"></span><h2>问制度</h2>
          <span class="aside">已收录 ${docs.documents} 份 · ${docs.articles} 条</span></div>
        <form class="search" id="kbForm">
          <input id="kbInput" type="search" placeholder="例如：转专业需要什么条件" enterkeyhint="search">
          <button type="submit">查</button>
        </form>
        <div id="kbResults"></div>
      </section>`;

    out += sec('校园办事入口', '官方系统', `<div class="card pad">` + svc.items.map((s) => `
      <div class="svc">
        <div><div class="n"><span class="cat">${esc(s.category)}</span>${esc(s.name)}</div>
          <div class="d">${esc(s.description || '')}</div></div>
        <a class="go" href="${esc(s.entry_url)}" target="_blank" rel="noopener">前往</a>
      </div>`).join('') + `</div>`);

    out += `</div>`;
    return out;
  }

  function bindKb() {
    const form = document.getElementById('kbForm');
    if (!form) return;
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const q = document.getElementById('kbInput').value.trim();
      const box = document.getElementById('kbResults');
      if (!q) return;
      box.innerHTML = `<div class="empty">检索中…</div>`;
      try {
        const d = await api('/api/kb/search?q=' + encodeURIComponent(q) + '&limit=5');
        if (!d.items.length) {
          box.innerHTML = `<div class="empty">没有找到相关条款。换个说法，或试试「转专业」「辅修」「考试违规」「学籍」。</div>`;
          return;
        }
        box.innerHTML = d.items.map((h) => `
          <div class="result">
            <div class="h">《${esc(h.title)}》${h.article_no ? `<span class="a">${esc(h.article_no)}</span>` : ''}</div>
            <div class="s">${esc(h.snippet)}</div>
            <div class="m">${esc(h.doc_no || '')} · ${esc(h.published || '')}${
              h.source_url ? ` · <a href="${esc(h.source_url)}" target="_blank" rel="noopener">原文</a>` : ''}</div>
          </div>`).join('');
      } catch (err) {
        box.innerHTML = `<div class="empty">检索失败，请稍后再试。</div>`;
      }
    });
  }

  /* ------------------------------------------------ 我的 */
  async function viewMe() {
    const d = await api('/api/sources');
    const s = d.student;
    const badge = (st) => st === 'ok' ? '<span class="badge ok">已接入</span>'
      : st === 'unverified' ? '<span class="badge unk">待验证</span>'
      : st === 'error' ? '<span class="badge warn">异常</span>' : `<span class="badge unk">${esc(st)}</span>`;

    let out = `<div class="view">
      ${sec('学生', '', `<div class="card pad">
        <div class="row"><span class="k">姓名</span><span class="v">${esc(s.name)} ${s.is_demo ? '<span class="badge demo">演示</span>' : ''}</span></div>
        <div class="row"><span class="k">学号</span><span class="v">${esc(s.student_no)}</span></div>
        <div class="row"><span class="k">院系专业</span><span class="v">${esc(s.college)} · ${esc(s.major)}</span></div>
        <div class="row"><span class="k">年级</span><span class="v">${esc(s.grade)} 级 · ${esc(s.class_name || '')}</span></div>
        <div class="row"><span class="k">校区</span><span class="v">${esc(s.campus || '')}</span></div>
      </div>`)}

      ${sec('数据来源', '如实标注', `<div class="card pad">` + d.sources.map((x) => `
        <div class="row" style="align-items:flex-start">
          <div><div style="font-weight:600">${esc(x.display_name || x.source_key)} ${badge(x.status)}</div>
            <div class="muted" style="margin-top:2px">${esc(x.note || '')}</div></div>
          <div class="v muted" style="white-space:nowrap">${esc(x.last_sync_at || '')}</div>
        </div>`).join('') + `</div>`)}

      ${sec('知识库', '', `<div class="card pad">
        <div class="row"><span class="k">制度文件</span><span class="v">${d.kb.documents} 份</span></div>
        <div class="row"><span class="k">条级切片</span><span class="v">${d.kb.chunks} 条（其中 ${d.kb.articles} 条带条号）</span></div>
        <div class="row"><span class="k">来源</span><span class="v">jwc.swupl.edu.cn 公开页面</span></div>
      </div>`)}

      ${sec('同步记录', '', `<div class="card pad">` + (d.logs.length ? d.logs.map((l) => `
        <div class="row"><div><b>${esc(l.source_key)}</b> <span class="muted">${esc(l.message || '')}</span></div>
          <span class="v muted">${esc(l.started_at || '')}</span></div>`).join('') : '<div class="empty">还没有同步记录。</div>') + `</div>`)}

      ${sec('隐私与数据', '', `<div class="card pad">
        <p class="muted" style="margin:0 0 8px">本机运行：数据存放在本机 SQLite，不上传云端。
        未接入任何登录态数据；当前展示的是演示数据与公开制度文件。</p>
        <div class="row"><span class="k">导出我的数据</span><span class="v"><a href="/api/export" target="_blank">下载 JSON</a></span></div>
      </div>`)}
    </div>`;
    return out;
  }

  /* ------------------------------------------------ 路由 */
  async function render() {
    view.innerHTML = `<div class="view"><div class="empty">加载中…</div></div>`;
    try {
      let html = '';
      if (state.tab === 'today') html = await viewToday();
      else if (state.tab === 'study') html = await viewStudy();
      else if (state.tab === 'service') html = await viewService();
      else html = await viewMe();
      view.innerHTML = html;
      // 更新顶部日期
      const dateEl = document.getElementById('topdate');
      if (dateEl && !dateEl.textContent) dateEl.textContent = new Date().toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'short' });
      bindView();
    } catch (err) {
      view.innerHTML = `<div class="view"><div class="empty">加载失败：${esc(err.message)}</div></div>`;
    }
  }

  function bindView() {
    // 分段切换
    view.querySelectorAll('[data-sub]').forEach((b) => b.addEventListener('click', () => {
      state.studySub = b.getAttribute('data-sub');
      if (state.studySub === 'schedule') state.week = null;
      render();
    }));
    // 周切换
    view.querySelectorAll('[data-week]').forEach((b) => b.addEventListener('click', () => {
      state.week = parseInt(b.getAttribute('data-week'), 10);
      render();
    }));
    // 课表 / 成绩 / 毕业 里的快捷问
    bindKb();
    // 今日页跳「学分 · 毕业」
    view.querySelectorAll('[data-nav-go]').forEach((b) => b.addEventListener('click', () => {
      state.tab = 'study';
      state.studySub = b.getAttribute('data-nav-go');
      document.querySelectorAll('.tabbar button').forEach((x) => x.classList.toggle('on', x.getAttribute('data-tab') === 'study'));
      render();
    }));
  }

  /* ------------------------------------------------ Tab */
  document.querySelectorAll('.tabbar button').forEach((b) => b.addEventListener('click', () => {
    state.tab = b.getAttribute('data-tab');
    document.querySelectorAll('.tabbar button').forEach((x) => x.classList.toggle('on', x === b));
    render();
  }));

  /* ------------------------------------------------ 对话抽屉 */
  const sheet = document.getElementById('sheet');
  const mask = document.getElementById('sheetMask');
  const msgs = document.getElementById('msgs');
  const chips = document.getElementById('chips');
  const form = document.getElementById('askForm');
  const input = document.getElementById('askInput');

  const QUICK = ['还差多少学分毕业', '我下周三有什么课', '有什么作业要交', '转专业需要什么条件', '考试什么时候'];

  function openSheet(preset) {
    sheet.hidden = false; mask.hidden = false;
    document.body.style.overflow = 'hidden';
    if (!msgs.childElementCount) {
      addMsg('a', '嗨，我是你的学业助理。可以查课表、成绩、学分、毕业要求，也可以查学校的制度条款。');
    }
    renderChips(QUICK);
    if (preset) ask(preset); else input.focus();
  }

  function closeSheet() {
    sheet.hidden = true; mask.hidden = true; document.body.style.overflow = '';
  }

  function renderChips(list) {
    chips.innerHTML = (list || []).map((c) => `<button type="button" class="chip">${esc(c)}</button>`).join('');
    chips.querySelectorAll('.chip').forEach((c) => c.addEventListener('click', () => ask(c.textContent)));
  }

  function addMsg(who, text, extraHtml) {
    const div = document.createElement('div');
    div.className = 'msg ' + who;
    div.textContent = text;
    if (extraHtml) {
      const wrap = document.createElement('div');
      wrap.className = 'cite';
      wrap.innerHTML = extraHtml;
      div.appendChild(wrap);
    }
    msgs.appendChild(div);
    msgs.scrollTop = msgs.scrollHeight;
    return div;
  }

  async function ask(q) {
    q = (q || '').trim();
    if (!q) return;
    addMsg('u', q);
    input.value = '';
    const pending = addMsg('a', '…');
    try {
      const res = await api('/api/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ q }),
      });
      pending.remove();
      let extra = '';
      if (res.citations && res.citations.length) {
        extra = res.citations.map((c) => `<div>《${esc(c.title)}》${c.article_no ? ' ' + esc(c.article_no) : ''}${
          c.source_url ? ` · <a href="${esc(c.source_url)}" target="_blank" rel="noopener">来源</a>` : ''}</div>`).join('');
      }
      addMsg('a', res.answer || '（没有回答）', extra);
      renderChips(res.suggestions && res.suggestions.length ? res.suggestions : QUICK);
    } catch (err) {
      pending.textContent = '请求失败，请稍后再试。';
    }
  }

  form.addEventListener('submit', (e) => { e.preventDefault(); ask(input.value); });
  document.getElementById('askFab').addEventListener('click', () => openSheet());
  document.getElementById('sheetClose').addEventListener('click', closeSheet);
  mask.addEventListener('click', closeSheet);

  /* ------------------------------------------------ 启动 */
  render();
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
})();
