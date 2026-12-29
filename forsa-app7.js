/* مركز الفرصة · تطبيق الفريق
   الخطوة 1: الحسابات والصلاحيات · الخطوة 2: المرضى والملفات والأرشيف
   كل الصلاحيات بتتحقق على السيرفر (Postgres). الواجهة بتخفي بس، مش بتحمي. */
(function () {
  "use strict";

  var SUPABASE_URL = "https://qmfiptfvzcscxuxebssg.supabase.co";
  var SUPABASE_KEY = "sb_publishable_r1zlgbFbfMM1klkP-ro2FA_Nel-O9Dt";
  var TOKEN_KEY = "forsa_staff_token";

  var state = {
    token: null, me: null, tab: "patients",
    patients: [], showArchived: false, search: "",
    medsDate: null, apptDate: null, tabTouched: false,
    staff: [], doctors: []
  };

  var ROLE_LABEL = { manager: "مدير", doctor: "دكتور", nurse: "تمريض" };

  var ERRORS = {
    BAD_CREDENTIALS: "الكود أو كلمة السر غلط.",
    LOCKED: "الحساب مقفول مؤقتًا بعد محاولات كتير. جرّب بعد ١٠ دقايق.",
    TOO_MANY_ATTEMPTS: "محاولات كتير من الشبكة دي. استنى ربع ساعة وجرّب تاني.",
    ACCOUNT_DISABLED: "الحساب موقوف. كلّم المدير.",
    UNAUTHENTICATED: "انتهت الجلسة. سجّل دخول تاني.",
    FORBIDDEN: "مش مسموح لك بالإجراء ده.",
    CODE_TAKEN: "الكود ده مستخدم بالفعل. اختار كود تاني.",
    WEAK_PASSWORD: "كلمة السر لازم ٨ حروف على الأقل ومتكونش نفس الكود.",
    BAD_CODE: "الكود أرقام بس، من ٣ لـ١٢ رقم.",
    BAD_ROLE: "الدور مش معروف.",
    BAD_NAME: "اكتب الاسم.",
    BAD_AGE: "السن لازم يكون بين ٠ و١٢٠.",
    BAD_DATE: "تاريخ الدخول مش صحيح.",
    BAD_DOCTOR: "اختار دكتور شغال من القايمة.",
    BAD_REASON: "اكتب سبب الخروج.",
    EMPTY_NOTE: "الملاحظة فاضية.",
    NOTE_TOO_LONG: "الملاحظة طويلة أوي (الحد ٤٠٠٠ حرف).",
    ALREADY_ARCHIVED: "الملف ده مؤرشف بالفعل.",
    ALREADY_GIVEN: "الجرعة دي متسجلة بالفعل — مش بتتسجل مرتين.",
    PATIENT_ARCHIVED: "الملف مؤرشف — مش ممكن تسجيل إعطاء عليه.",
    BAD_DRUG: "اكتب اسم الدواء.",
    BAD_FREQUENCY: "عدد المرات في اليوم من ١ لـ٤.",
    BAD_DAYS: "عدد الأيام من ١ لـ١٤.",
    NO_SLOTS: "مفيش جرعات في اليوم ده.",
    CONFLICT_DOCTOR: "الدكتور عنده موعد تاني في نفس الوقت.",
    CONFLICT_PATIENT: "المريض عنده موعد تاني في نفس الوقت.",
    PAST_TIME: "الوقت اللي اختارته عدّى. اختار وقت جاي.",
    BAD_TIME: "الوقت مش صحيح.",
    BAD_DURATION: "مدة الموعد من ٥ لـ١٢٠ دقيقة.",
    TOO_EARLY: "لسه ميعاد الموعد مجاش.",
    ALREADY_DONE: "الموعد ده اتسجل خلاص.",
    CANNOT_CANCEL_PAST: "مينفعش تلغي موعد عدّى. سجّل حضور أو غياب.",
    BAD_STATUS: "الحالة مش معروفة.",
    HANDOVER_SELF: "مينفعش تسلّم الوردية لنفسك.",
    BAD_RECEIVER: "اختار زميل مفعّل (تمريض أو مدير).",
    NOT_RECEIVER: "التسليم ده مش ليك.",
    ALREADY_ACKED: "اتأكد الاستلام خلاص.",
    NOT_FOUND: "مش موجود.",
    CANNOT_DISABLE_SELF: "مش ممكن توقف حسابك انت.",
    CANNOT_DEMOTE_SELF: "مش ممكن تغيّر دورك انت.",
    BAD_OLD_PASSWORD: "كلمة السر الحالية غلط.",
    NETWORK: "مفيش اتصال بالسيرفر. اتأكد من النت وجرّب تاني.",
    MUST_CHANGE_PASSWORD: "لازم تغيّر كلمة السر الأول."
  };

  // ---------------------------------------------------------------- أدوات
  function $(id) { return document.getElementById(id); }
  function el(tag, cls, html) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html != null) e.innerHTML = html;
    return e;
  }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function toast(t) {
    var n = $("toast");
    n.textContent = t; n.hidden = false;
    clearTimeout(n._h); n._h = setTimeout(function () { n.hidden = true; }, 2800);
  }
  function showMsg(node, text, ok) {
    if (!node) return;
    if (!text) { node.hidden = true; node.textContent = ""; return; }
    node.textContent = text;
    node.className = "msg " + (ok ? "msg-ok" : "msg-error");
    node.hidden = false;
  }
  function errText(e) {
    if (!e) return "حصل خطأ. جرّب تاني.";
    if (ERRORS[e.message]) return ERRORS[e.message];
    if (e.message && /^[A-Z_]+$/.test(e.message)) return "حصل خطأ (" + e.message + ").";
    return "حصل خطأ. جرّب تاني.";
  }
  function fmtDate(iso) {
    if (!iso) return "—";
    try {
      var d = new Date(iso);
      if (isNaN(d.getTime())) return String(iso);
      return d.toLocaleDateString("ar-EG", { timeZone: "Africa/Cairo", day: "numeric", month: "short", year: "numeric" });
    } catch (e) { return String(iso); }
  }
  function fmtDateTime(iso) {
    if (!iso) return "—";
    try {
      return new Date(iso).toLocaleString("ar-EG", {
        timeZone: "Africa/Cairo", day: "numeric", month: "short", hour: "numeric", minute: "2-digit"
      });
    } catch (e) { return String(iso); }
  }
  function arDigits(n) {
    return String(n == null ? "" : n).replace(/[0-9]/g, function (d) { return "٠١٢٣٤٥٦٧٨٩"[+d]; });
  }
  function arTimes(n) {
    if (n === 1) return "مرة واحدة في اليوم";
    if (n === 2) return "مرتين في اليوم";
    return arDigits(n) + " مرات في اليوم";
  }
  function arDays(n) {
    if (n === 1) return "يوم واحد";
    if (n === 2) return "يومين";
    if (n >= 3 && n <= 10) return arDigits(n) + " أيام";
    return arDigits(n) + " يوم";
  }
  function genPassword() {
    var letters = "abcdefghjkmnpqrstuvwxyz", upper = "ABCDEFGHJKMNPQRSTUVWXYZ", digits = "23456789";
    var all = letters + upper + digits, out = [upper[Math.floor(Math.random() * upper.length)]];
    for (var i = 0; i < 9; i++) out.push(all[Math.floor(Math.random() * all.length)]);
    out.push(digits[Math.floor(Math.random() * digits.length)]);
    return out.join("");
  }
  function copyText(t) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(t).then(function () { toast("اتنسخ"); },
        function () { toast("مش قادر أنسخ"); });
    } else { toast("مش قادر أنسخ"); }
  }

  function rpc(fn, body) {
    return fetch(SUPABASE_URL + "/rest/v1/rpc/" + fn, {
      method: "POST",
      headers: {
        "apikey": SUPABASE_KEY,
        "Authorization": "Bearer " + SUPABASE_KEY,
        "Content-Type": "application/json",
        "Accept": "application/json"
      },
      body: JSON.stringify(body || {})
    }).then(function (res) {
      return res.text().then(function (txt) {
        var data = null;
        if (txt) { try { data = JSON.parse(txt); } catch (e) { data = { message: txt }; } }
        if (!res.ok) {
          var err = new Error((data && data.message) || "NETWORK");
          err.status = res.status; err.detail = data;
          if (err.message === "UNAUTHENTICATED" || err.message === "ACCOUNT_DISABLED") {
            clearSession(); toast(ERRORS[err.message]);
          }
          throw err;
        }
        return data;
      });
    }, function () { throw new Error("NETWORK"); });
  }

  // ---------------------------------------------------------------- الجلسة
  function saveToken(t) { state.token = t; try { sessionStorage.setItem(TOKEN_KEY, t); } catch (e) {} }
  function clearSession() {
    state.token = null; state.me = null;
    try { sessionStorage.removeItem(TOKEN_KEY); } catch (e) {}
    closeSheet();
    $("app-screen").hidden = true;
    $("login-screen").hidden = false;
  }
  function boot() {
    var saved = null;
    try { saved = sessionStorage.getItem(TOKEN_KEY); } catch (e) {}
    if (!saved) return;
    state.token = saved;
    rpc("clinic_me", { p_token: saved }).then(function (me) {
      state.me = me; enterApp();
    }).catch(function () { clearSession(); });
  }

  // ---------------------------------------------------------------- الدخول
  $("login-form").addEventListener("submit", function (ev) {
    ev.preventDefault();
    var btn = $("login-btn"), code = $("login-code").value.trim(), pass = $("login-password").value;
    showMsg($("login-error"), "");
    if (!code || !pass) { showMsg($("login-error"), "اكتب الكود وكلمة السر."); return; }
    if (!/^\d{6}$/.test(code)) { showMsg($("login-error"), "الكود ٦ أرقام بالظبط."); return; }
    btn.disabled = true; btn.innerHTML = '<span class="spin"></span> بنتحقق…';
    rpc("clinic_login", { p_code: code, p_password: pass }).then(function (res) {
      if (!res || res.ok !== true) {
        showMsg($("login-error"), errText({ message: (res && res.error) || "BAD_CREDENTIALS" }));
        return;
      }
      saveToken(res.token); state.me = res.staff; $("login-password").value = "";
      enterApp();
    }).catch(function (e) {
      showMsg($("login-error"), errText(e));
    }).then(function () { btn.disabled = false; btn.textContent = "دخول"; });
  });

  $("pw-toggle").addEventListener("click", function () {
    var f = $("login-password"), show = f.type === "password";
    f.type = show ? "text" : "password";
    this.textContent = show ? "إخفاء" : "إظهار";
  });

  $("pw-btn").addEventListener("click", function () { openSelfPassword(); });

  function openSelfPassword() {
    var body = '<form>' +
      '<label class="field"><span>كلمة السر الحالية</span><input id="sp-old" type="password" autocomplete="current-password" required></label>' +
      '<label class="field"><span>كلمة السر الجديدة (٨ حروف على الأقل)</span><input id="sp-new" type="password" autocomplete="new-password" required></label>' +
      '<p class="muted">بعد الحفظ، أي جهاز تاني مفتوح بحسابك هيتقفل.</p>' +
      '<p class="msg" hidden></p>' +
      '<button class="btn btn-primary btn-block" type="submit">حفظ كلمة السر</button></form>';
    openSheet("تغيير كلمة السر", state.me.full_name + " · كود " + state.me.code, body, function (form) {
      return rpc("clinic_change_password", {
        p_token: state.token, p_old_password: $("sp-old").value, p_new_password: $("sp-new").value
      }).then(function (res) {
        if (!res || res.ok !== true) { showMsg(form.querySelector(".msg"), errText({ message: (res && res.error) || "WEAK_PASSWORD" })); return; }
        state.me.must_change_password = false;
        closeSheet();
        toast("اتغيرت كلمة السر");
      });
    });
  }

  $("logout-btn").addEventListener("click", function () {
    var t = state.token;
    clearSession();
    if (t) rpc("clinic_logout", { p_token: t }).catch(function () {});
  });

  // ---------------------------------------------------------------- التطبيق
  function tabsFor(role) {
    if (role === "manager") return [["patients", "المرضى"], ["meds", "الأدوية"], ["appts", "المواعيد"], ["summary", "الملخص"], ["team", "الفريق"], ["log", "السجل"], ["about", "عن التطبيق"]];
    if (role === "doctor") return [["patients", "مرضاي"], ["meds", "الأدوية"], ["appts", "المواعيد"], ["about", "عن التطبيق"]];
    return [["meds", "أدوية النهاردة"], ["appts", "مواعيد النهاردة"], ["shifts", "الوردية"], ["patients", "المرضى"], ["about", "عن التطبيق"]];
  }

  function enterApp() {
    $("login-screen").hidden = true;
    $("app-screen").hidden = false;
    var me = state.me;
    $("me-name").textContent = me.full_name;
    $("me-role").textContent = ROLE_LABEL[me.role] || me.role;

    var tabs = me.must_change_password ? [] : tabsFor(me.role);
    if (!state.tabTouched && me.role === "nurse") state.tab = "meds";
    if (tabs.length && !tabs.some(function (t) { return t[0] === state.tab; })) state.tab = "patients";
    var nav = $("nav");
    nav.innerHTML = "";
    tabs.forEach(function (t) {
      var b = el("button", t[0] === state.tab ? "is-on" : "", esc(t[1]));
      b.addEventListener("click", function () { state.tab = t[0]; state.tabTouched = true; enterApp(); });
      nav.appendChild(b);
    });

    render();
  }

  function render() {
    var view = $("view");
    view.innerHTML = "";
    if (state.me.must_change_password) { view.appendChild(pwBanner()); return; }
    if (state.tab === "patients") renderPatients(view);
    else if (state.tab === "meds") renderMeds(view);
    else if (state.tab === "appts") renderAppts(view);
    else if (state.tab === "summary") renderSummary(view);
    else if (state.tab === "shifts") renderShifts(view);
    else if (state.tab === "team") renderTeam(view);
    else if (state.tab === "about") renderAbout(view);
    else renderLog(view);
  }

  function pwBanner() {
    var c = el("div", "card card-warn",
      '<h2 class="card-title">غيّر كلمة السر</h2><p class="muted">كلمة السر دي جاية من المدير. اختار واحدة جديدة لنفسك.</p>' +
      '<form class="grid-form">' +
      '<label class="field"><span>كلمة السر الحالية</span><input id="pw-old" type="password" autocomplete="current-password" required></label>' +
      '<label class="field"><span>كلمة السر الجديدة (٨ حروف على الأقل)</span><input id="pw-new" type="password" autocomplete="new-password" required></label>' +
      '<p class="msg" hidden></p><button class="btn btn-primary" type="submit">حفظ كلمة السر</button></form>');
    c.querySelector("form").addEventListener("submit", function (ev) {
      ev.preventDefault();
      var btn = ev.target.querySelector("button"), msg = ev.target.querySelector(".msg");
      btn.disabled = true;
      rpc("clinic_change_password", {
        p_token: state.token, p_old_password: $("pw-old").value, p_new_password: $("pw-new").value
      }).then(function (res) {
        if (!res || res.ok !== true) { showMsg(msg, errText({ message: (res && res.error) || "WEAK_PASSWORD" })); return; }
        state.me.must_change_password = false;
        toast("اتغيرت كلمة السر");
        render();
      }).catch(function (e) { showMsg(msg, errText(e)); })
        .then(function () { btn.disabled = false; });
    });
    return c;
  }

  // ---------------------------------------------------------------- المرضى
  function renderPatients(view) {
    var me = state.me;
    var canAdd = me.role === "manager" || me.role === "doctor";

    var head = el("div", "searchbar");
    var input = el("input");
    input.type = "search"; input.placeholder = "ابحث بالاسم أو كود الملف أو الغرفة";
    input.value = state.search;
    var tmr = null;
    input.addEventListener("input", function () {
      state.search = input.value;
      clearTimeout(tmr);
      tmr = setTimeout(loadPatients, 300);
    });
    head.appendChild(input);
    view.appendChild(head);

    if (me.role === "manager") {
      var filters = el("div", "filters");
      [["0", "المرضى الحاليين"], ["1", "الأرشيف"]].forEach(function (f) {
        var b = el("button", (String(state.showArchived ? 1 : 0) === f[0]) ? "is-on" : "", f[1]);
        b.addEventListener("click", function () {
          state.showArchived = f[0] === "1";
          render();
        });
        filters.appendChild(b);
      });
      view.appendChild(filters);
    }

    if (canAdd) {
      var addBtn = el("button", "btn btn-primary btn-block", "＋ تسجيل مريض جديد");
      addBtn.style.marginBottom = "14px";
      addBtn.addEventListener("click", openAddPatient);
      view.appendChild(addBtn);
    }

    var msg = el("p", "msg", ""); msg.hidden = true; msg.id = "pat-msg";
    view.appendChild(msg);

    var list = el("div", "list"); list.id = "pat-list";
    list.innerHTML = '<p class="muted">بنحمّل…</p>';
    view.appendChild(list);
    loadPatients();
  }

  function loadPatients() {
    var list = $("pat-list");
    if (!list) return;
    rpc("clinic_list_patients", {
      p_token: state.token,
      p_include_archived: state.me.role === "manager" ? state.showArchived : false,
      p_search: state.search || null
    }).then(function (res) {
      state.patients = res.patients || [];
      renderPatientList(res);
    }).catch(function (e) { showMsg($("pat-msg"), errText(e)); });
  }

  function renderPatientList(res) {
    var list = $("pat-list");
    if (!list) return;
    list.innerHTML = "";
    var items = state.patients;

    if (!items.length) {
      list.innerHTML = '<p class="muted">' +
        (state.showArchived ? "الأرشيف فاضي." : "مفيش مرضى مسجلين لسه.") + "</p>";
      return;
    }

    items.forEach(function (p) {
      var card = el("div", "patient" + (p.status === "archived" ? " is-off" : ""));
      var pills = '<span class="pill code-tag">' + esc(p.file_code) + "</span>";
      if (p.room) pills += '<span class="pill">' + esc(p.room) + "</span>";
      if (p.age != null) pills += '<span class="pill">' + esc(p.age) + " سنة</span>";
      if (p.doctor_name) pills += '<span class="pill pill-role">د. ' + esc(p.doctor_name) + "</span>";
      if (p.status === "archived") pills += '<span class="pill pill-off">مؤرشف</span>';

      card.innerHTML =
        '<div class="patient-top"><div>' +
          '<p class="patient-name">' + esc(p.full_name) + "</p>" +
          '<p class="patient-sub">دخل: ' + fmtDate(p.admitted_at) +
            (p.status === "archived" ? " · خرج: " + fmtDate(p.archived_at) : "") + "</p>" +
        "</div></div>" +
        '<div class="patient-meta">' + pills + "</div>";
      card.addEventListener("click", function () { openPatient(p.id); });
      list.appendChild(card);
    });
  }

  function openAddPatient() {
    var me = state.me;
    var body =
      '<form>' +
      '<label class="field"><span>اسم المريض</span><input id="ap-name" type="text" required></label>' +
      '<label class="field"><span>السن</span><input id="ap-age" type="number" inputmode="numeric" min="0" max="120"></label>' +
      '<label class="field"><span>الغرفة</span><input id="ap-room" type="text" placeholder="مثال: غرفة ٥"></label>' +
      '<label class="field"><span>تاريخ الدخول</span><input id="ap-date" type="date" value="' + todayISO() + '"></label>' +
      (me.role === "manager"
        ? '<label class="field"><span>الدكتور المسؤول</span><select id="ap-doctor"><option value="">— بدون —</option></select></label>'
        : '<input id="ap-doctor" type="hidden" value="">') +
      '<p class="msg" hidden></p>' +
      '<button class="btn btn-primary btn-block" type="submit">تسجيل المريض</button></form>';

    openSheet("تسجيل مريض جديد", "البيانات الأساسية بس في الخطوة دي", body, function (form) {
      var payload = {
        p_token: state.token,
        p_full_name: $("ap-name").value.trim(),
        p_age: $("ap-age").value === "" ? null : parseInt($("ap-age").value, 10),
        p_room: $("ap-room").value.trim(),
        p_doctor_id: ($("ap-doctor") && $("ap-doctor").value) ? $("ap-doctor").value : null,
        p_admitted_at: $("ap-date").value || null
      };
      return rpc("clinic_create_patient", payload).then(function (p) {
        toast("اتسجل · " + p.file_code);
        closeSheet();
        loadPatients();
      });
    });

    if (me.role === "manager") {
      rpc("clinic_list_doctors", { p_token: state.token }).then(function (res) {
        var sel = $("ap-doctor");
        if (!sel) return;
        (res.doctors || []).forEach(function (d) {
          var o = document.createElement("option");
          o.value = d.id; o.textContent = "د. " + d.full_name + (d.job_title ? " — " + d.job_title : "");
          sel.appendChild(o);
        });
      }).catch(function () {});
    }
  }

  function todayISO() {
    var d = new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }

  function openPatient(id) {
    openSheet("ملف المريض", "بنحمّل…", '<p class="muted">لحظة…</p>', null);
    rpc("clinic_get_patient", { p_token: state.token, p_patient_id: id }).then(function (p) {
      renderPatientSheet(p);
    }).catch(function (e) {
      closeSheet(); toast(errText(e));
    });
  }

  function renderPatientSheet(p) {
    var me = state.me;
    var canNote = (me.role === "manager" || (me.role === "doctor" && p.doctor_id === me.id)) && p.status === "active";
    var canArchive = me.role === "manager" && p.status === "active";

    var html = "";
    html += '<div class="patient-meta" style="margin:0 0 10px">' +
      '<span class="pill code-tag">' + esc(p.file_code) + "</span>" +
      '<span class="pill ' + (p.status === "archived" ? "pill-off" : "pill-on") + '">' +
        (p.status === "archived" ? "مؤرشف" : "نشط") + "</span></div>";

    html += '<div class="info-grid">' +
      '<div class="info-cell"><span class="info-lbl">السن</span><span class="info-val">' + (p.age != null ? esc(p.age) + " سنة" : "—") + "</span></div>" +
      '<div class="info-cell"><span class="info-lbl">الغرفة</span><span class="info-val">' + esc(p.room || "—") + "</span></div>" +
      '<div class="info-cell"><span class="info-lbl">تاريخ الدخول</span><span class="info-val">' + fmtDate(p.admitted_at) + "</span></div>" +
      '<div class="info-cell"><span class="info-lbl">الدكتور المسؤول</span><span class="info-val">' + esc(p.doctor_name ? "د. " + p.doctor_name : "—") + "</span></div>" +
      "</div>";

    if (p.status === "archived") {
      html += '<div class="card card-warn" style="margin:0 0 12px">' +
        '<strong>الملف مؤرشف</strong><p class="muted" style="margin:4px 0 0">' +
        "السبب: " + esc(p.archive_reason || "—") + " · بتاريخ " + fmtDateTime(p.archived_at) + "</p></div>";
    }

    var canPrescribe = (me.role === "manager" || (me.role === "doctor" && p.doctor_id === me.id)) && p.status === "active";

    html += '<div class="section-title">الأدوية الموصوفة</div>';
    html += '<div class="rx-list" id="rx-box"><p class="muted">بنحمّل…</p></div>';
    if (canPrescribe) {
      html += '<button class="btn btn-ghost btn-block" type="button" id="rx-add" style="margin-bottom:14px">+ وصف دواء جديد</button>';
    }

    if (p.notes_visible) {
      html += '<div class="section-title">الملاحظات</div>';
      html += '<div class="notes" id="notes-box">' + notesHTML(p.notes) + "</div>";
      if (canNote) {
        html += '<form id="note-form">' +
          '<label class="field"><span>ملاحظة جديدة</span>' +
          '<textarea id="note-text" placeholder="اكتب ملاحظة عن الحالة…" maxlength="4000"></textarea></label>' +
          '<p class="msg" hidden></p>' +
          '<button class="btn btn-primary btn-block" type="submit">إضافة الملاحظة</button></form>';
      }
    } else {
      html += '<p class="muted">الملاحظات الطبية مش ظاهرة لحسابك.</p>';
    }

    if (canArchive) {
      html += '<div class="danger-zone"><button class="btn btn-danger btn-block" id="archive-btn" type="button">أرشفة الملف (خروج المريض)</button></div>';
    }

    openSheet(p.full_name, "ملف " + p.file_code, html, null);

    var rxBox = $("rx-box");
    var canSeeRxNote = me.role !== "nurse";
    function loadRx() {
      rpc("clinic_list_prescriptions", { p_token: state.token, p_patient_id: p.id }).then(function (res) {
        if ($("rx-box")) $("rx-box").innerHTML = rxHTML((res && res.prescriptions) || [], canSeeRxNote);
      }).catch(function (e) {
        if ($("rx-box")) $("rx-box").innerHTML = '<p class="msg msg-error">' + esc(errText(e)) + "</p>";
      });
    }
    if (rxBox) loadRx();
    var rxAdd = $("rx-add");
    if (rxAdd) rxAdd.addEventListener("click", function () { openRxSheet(p, function () { loadRx(); }); });

    var noteForm = $("note-form");
    if (noteForm) {
      noteForm.addEventListener("submit", function (ev) {
        ev.preventDefault();
        var btn = noteForm.querySelector("button"), msg = noteForm.querySelector(".msg");
        var text = $("note-text").value.trim();
        if (!text) { showMsg(msg, ERRORS.EMPTY_NOTE); return; }
        btn.disabled = true;
        rpc("clinic_add_note", { p_token: state.token, p_patient_id: p.id, p_note: text })
          .then(function () {
            toast("اتضافت الملاحظة");
            return rpc("clinic_get_patient", { p_token: state.token, p_patient_id: p.id });
          })
          .then(function (fresh) { renderPatientSheet(fresh); loadPatients(); })
          .catch(function (e) { showMsg(msg, errText(e)); btn.disabled = false; });
      });
    }

    var archiveBtn = $("archive-btn");
    if (archiveBtn) {
      archiveBtn.addEventListener("click", function () {
        var body = '<form><label class="field"><span>سبب الخروج / الأرشفة</span>' +
          '<textarea id="arch-reason" placeholder="مثال: خرج بتحسن، تحويل لمكان تاني…" maxlength="500"></textarea></label>' +
          '<p class="muted">الملف مش هيتمسح — بيروح الأرشيف ويختفي من القايمة النشطة.</p>' +
          '<p class="msg" hidden></p>' +
          '<button class="btn btn-danger btn-block" type="submit">تأكيد الأرشفة</button></form>';
        openSheet("أرشفة ملف " + p.file_code, p.full_name, body, function (form) {
          var reason = $("arch-reason").value.trim();
          if (!reason) { showMsg(form.querySelector(".msg"), ERRORS.BAD_REASON); return Promise.reject({ message: "__handled" }); }
          return rpc("clinic_archive_patient", { p_token: state.token, p_patient_id: p.id, p_reason: reason })
            .then(function () {
              toast("اتأرشف");
              closeSheet();
              loadPatients();
            });
        });
      });
    }
  }

  function notesHTML(notes) {
    if (!notes || !notes.length) return '<p class="muted">مفيش ملاحظات لسه.</p>';
    return notes.map(function (n) {
      return '<div class="note"><div class="note-head"><span>' + esc(n.author_name) +
        " · " + (ROLE_LABEL[n.author_role] || esc(n.author_role)) + "</span><span>" +
        fmtDateTime(n.created_at) + "</span></div>" +
        '<div class="note-body">' + esc(n.note) + "</div></div>";
    }).join("");
  }

  // ---------------------------------------------------------------- الأدوية
  function shiftDate(iso, n) {
    var d = new Date(iso + "T12:00:00");
    d.setDate(d.getDate() + n);
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }

  function renderMeds(view) {
    if (!state.medsDate) state.medsDate = todayISO();
    var head = el("div", "meds-head");
    head.innerHTML =
      '<div class="stats" id="meds-stats">' +
        '<div class="stat"><span class="stat-num" id="meds-total">—</span><span class="stat-lbl">جرعات اليوم</span></div>' +
        '<div class="stat"><span class="stat-num" id="meds-given">—</span><span class="stat-lbl">اتعطت</span></div>' +
        '<div class="stat"><span class="stat-num" id="meds-wait">—</span><span class="stat-lbl">مستنية</span></div>' +
      "</div>" +
      '<div class="daybar">' +
        '<button class="btn btn-ghost btn-sm" type="button" id="meds-prev">اليوم السابق</button>' +
        '<input id="meds-date" type="date" value="' + state.medsDate + '">' +
        '<button class="btn btn-ghost btn-sm" type="button" id="meds-next">اليوم التالي</button>' +
      "</div>" +
      '<button class="btn btn-ghost btn-sm" type="button" id="meds-today" style="width:100%;margin-bottom:12px">رجّعني للنهاردة</button>';
    view.appendChild(head);
    var box = el("div", "list");
    box.id = "meds-list";
    box.innerHTML = '<p class="muted">بنحمّل…</p>';
    view.appendChild(box);

    $("meds-prev").addEventListener("click", function () { state.medsDate = shiftDate(state.medsDate, -1); renderMeds($("view")); });
    $("meds-next").addEventListener("click", function () { state.medsDate = shiftDate(state.medsDate, 1); renderMeds($("view")); });
    $("meds-today").addEventListener("click", function () { state.medsDate = todayISO(); renderMeds($("view")); });
    $("meds-date").addEventListener("change", function (e) {
      if (e.target.value) { state.medsDate = e.target.value; renderMeds($("view")); }
    });
    loadMeds();
  }

  function loadMeds() {
    rpc("clinic_list_doses", { p_token: state.token, p_date: state.medsDate }).then(function (res) {
      renderDoseList(res);
    }).catch(function (e) {
      var box = $("meds-list");
      if (box) box.innerHTML = '<p class="msg msg-error">' + esc(errText(e)) + "</p>";
    });
  }

  function renderDoseList(res) {
    var box = $("meds-list");
    if (!box) return;
    var doses = (res && res.doses) || [];
    var given = doses.filter(function (d) { return d.given; }).length;
    if ($("meds-total")) {
      $("meds-total").textContent = arDigits(doses.length);
      $("meds-given").textContent = arDigits(given);
      $("meds-wait").textContent = arDigits(doses.length - given);
    }
    box.innerHTML = "";
    if (!doses.length) {
      box.innerHTML = '<p class="muted">' + (res && res.role === "nurse" ? "مفيش جرعات مسجلة عليك في اليوم ده." : "مفيش جرعات في اليوم ده.") + "</p>";
      return;
    }
    var canRecord = !!(res && res.can_record);
    doses.forEach(function (d) {
      var card = el("div", "dose" + (d.given ? " is-given" : ""));
      var html = '<div class="dose-top"><span class="dose-time">' + esc(d.slot_time) + "</span>" +
        '<span class="pill ' + (d.given ? "pill-on" : "pill-wait") + '">' + (d.given ? "اتعطت" : "مستنية") + "</span></div>" +
        '<div class="dose-drug">' + esc(d.drug_name) + (d.dose ? ' · <span class="muted-inline">' + esc(d.dose) + "</span>" : "") + "</div>" +
        '<div class="dose-patient">' + esc(d.patient_name) + ' <span class="code-tag-sm">' + esc(d.file_code) + "</span>" +
          (d.room ? " · " + esc(d.room) : "") + "</div>" +
        '<div class="dose-meta">د. ' + esc(d.doctor_name) + "</div>";
      if (d.given) {
        html += '<div class="dose-given">اتعطت ' + fmtDateTime(d.given_at) + " · " + esc(d.given_by_name) +
          " (" + (ROLE_LABEL[d.given_by_role] || esc(d.given_by_role)) + ")" +
          (d.given_note ? '<div class="dose-note">' + esc(d.given_note) + "</div>" : "") + "</div>";
      } else if (canRecord) {
        html += '<button class="btn btn-primary btn-block btn-sm" type="button" data-slot="' + esc(d.slot_id) + '">تسجيل الإعطاء</button>';
      }
      card.innerHTML = html;
      var b = card.querySelector("button[data-slot]");
      if (b) b.addEventListener("click", function () { openRecordDose(d); });
      box.appendChild(card);
    });
  }

  function openRecordDose(d) {
    var body = '<form>' +
      '<div class="info-grid" style="margin-bottom:12px">' +
        '<div class="info-cell"><span class="info-lbl">الوقت</span><span class="info-val">' + esc(d.slot_time) + "</span></div>" +
        '<div class="info-cell"><span class="info-lbl">المريض</span><span class="info-val">' + esc(d.patient_name) + "</span></div>" +
        '<div class="info-cell"><span class="info-lbl">الدواء</span><span class="info-val">' + esc(d.drug_name) + "</span></div>" +
        '<div class="info-cell"><span class="info-lbl">الجرعة</span><span class="info-val">' + esc(d.dose || "—") + "</span></div>" +
      "</div>" +
      '<label class="field"><span>ملاحظة (اختياري)</span><input id="dose-note" type="text" maxlength="200" placeholder="مثال: المريض رفض، أو اتأخر ١٠ دقايق"></label>' +
      '<p class="muted">التسجيل بيتحفظ باسمك وبالوقت الحقيقي، ومش ممكن يتعدّل أو يتمسح بعد كده.</p>' +
      '<p class="msg" hidden></p>' +
      '<button class="btn btn-primary btn-block" type="submit">تأكيد إن الجرعة اتعطت</button></form>';
    openSheet("تسجيل إعطاء · " + d.drug_name, d.patient_name + " · " + d.slot_time, body, function (form) {
      var note = ($("dose-note").value || "").trim();
      return rpc("clinic_record_dose", { p_token: state.token, p_slot_id: d.slot_id, p_note: note || null })
        .then(function (res) {
          if (!res || res.ok !== true) throw { message: (res && res.error) || "UNKNOWN" };
          toast("اتسجلت الجرعة");
          closeSheet();
          loadMeds();
        })
        .catch(function (e) {
          showMsg(form.querySelector(".msg"), errText(e));
          loadMeds();
          throw { message: "__handled" };
        });
    });
  }

  // أدوية المريض جوه ملفه
  function rxHTML(list, canSee) {
    if (!list || !list.length) return '<p class="muted">مفيش أدوية موصوفة.</p>';
    return list.map(function (r) {
      return '<div class="rx"><div class="rx-head"><strong>' + esc(r.drug_name) + "</strong>" +
        (r.dose ? '<span class="muted-inline">' + esc(r.dose) + "</span>" : "") +
        '<span class="pill ' + (r.given_count >= r.total_slots && r.total_slots > 0 ? "pill-on" : "pill-wait") + '">' +
          arDigits(r.given_count || 0) + " / " + arDigits(r.total_slots || 0) + " جرعة</span></div>" +
        '<div class="rx-meta">' + esc(arTimes(r.times_per_day)) + " · " + esc(arDays(r.days)) + " · من " + fmtDate(r.start_date) +
          " · د. " + esc(r.doctor_name) + "</div>" +
        (canSee && r.note ? '<div class="rx-note">' + esc(r.note) + "</div>" : "") + "</div>";
    }).join("");
  }

  function openRxSheet(p, onDone) {
    var body = '<form>' +
      '<label class="field"><span>اسم الدواء</span><input id="rx-drug" type="text" maxlength="80" placeholder="مثال: باراسيتامول" required></label>' +
      '<label class="field"><span>الجرعة</span><input id="rx-dose" type="text" maxlength="60" placeholder="مثال: قرص ٥٠٠ مجم"></label>' +
      '<label class="field"><span>عدد المرات في اليوم</span><select id="rx-times">' +
        '<option value="1">مرة واحدة (٩ ص)</option>' +
        '<option value="2">مرتين (٩ ص · ٩ م)</option>' +
        '<option value="3" selected>٣ مرات (٨ ص · ٤ م · ١٠ م)</option>' +
        '<option value="4">٤ مرات (٦ ص · ١٢ م · ٦ م · ١٢ ص)</option>' +
      "</select></label>" +
      '<label class="field"><span>عدد الأيام (١ لـ١٤)</span><input id="rx-days" type="number" min="1" max="14" value="3" required></label>' +
      '<label class="field"><span>ملاحظة (اختياري)</span><input id="rx-note" type="text" maxlength="300" placeholder="مثال: بعد الأكل"></label>' +
      '<p class="muted">الجرعات بتتولّد لوحدها على الجدول، والتمريض بيسجل كل جرعة مرة واحدة بس.</p>' +
      '<p class="msg" hidden></p>' +
      '<button class="btn btn-primary btn-block" type="submit">حفظ الوصفة</button></form>';
    openSheet("وصفة جديدة", p.full_name + " · " + p.file_code, body, function (form) {
      var drug = ($("rx-drug").value || "").trim();
      if (!drug) { showMsg(form.querySelector(".msg"), ERRORS.BAD_DRUG); throw { message: "__handled" }; }
      var payload = {
        p_token: state.token, p_patient_id: p.id, p_drug_name: drug,
        p_dose: ($("rx-dose").value || "").trim() || null,
        p_times_per_day: parseInt($("rx-times").value, 10),
        p_days: parseInt($("rx-days").value, 10),
        p_note: ($("rx-note").value || "").trim() || null
      };
      return rpc("clinic_create_prescription", payload).then(function (res) {
        if (!res || res.ok !== true) throw { message: (res && res.error) || "UNKNOWN" };
        toast("اتحفظت الوصفة · " + arDigits(res.slots_created) + " جرعة");
        closeSheet();
        if (onDone) onDone();
      });
    });
  }

  // ---------------------------------------------------------------- المواعيد
  var APPT_STATUS = {
    booked: ["محجوز", "pill-wait"],
    attended: ["حضر", "pill-on"],
    no_show: ["غاب", "pill-off"],
    canceled: ["ملغي", "pill-off"]
  };

  function renderAppts(view) {
    var me = state.me;
    if (!state.apptDate) state.apptDate = todayISO();
    var isNurse = me.role === "nurse";

    var head = el("div", "meds-head");
    var bar = isNurse
      ? '<p class="muted">التمريض بيشوف مواعيد النهاردة بس.</p>'
      : '<div class="daybar">' +
          '<button class="btn btn-ghost btn-sm" type="button" id="appt-prev">اليوم السابق</button>' +
          '<input id="appt-date" type="date" value="' + state.apptDate + '">' +
          '<button class="btn btn-ghost btn-sm" type="button" id="appt-next">اليوم التالي</button>' +
        "</div>" +
        '<button class="btn btn-ghost btn-sm" type="button" id="appt-today" style="width:100%;margin-bottom:12px">رجّعني للنهاردة</button>';
    head.innerHTML =
      '<div class="stats" id="appt-stats">' +
        '<div class="stat"><span class="stat-num" id="appt-total">—</span><span class="stat-lbl">مواعيد</span></div>' +
        '<div class="stat"><span class="stat-num" id="appt-att">—</span><span class="stat-lbl">حضر</span></div>' +
        '<div class="stat"><span class="stat-num" id="appt-miss">—</span><span class="stat-lbl">غاب</span></div>' +
        '<div class="stat"><span class="stat-num" id="appt-wait">—</span><span class="stat-lbl">مستني</span></div>' +
      "</div>" + bar;
    view.appendChild(head);

    if (!isNurse) {
      var addBtn = el("button", "btn btn-primary btn-block", "＋ موعد جديد");
      addBtn.style.marginBottom = "14px";
      addBtn.addEventListener("click", openNewAppt);
      view.appendChild(addBtn);
    }

    var box = el("div", "list");
    box.id = "appt-list";
    box.innerHTML = '<p class="muted">بنحمّل…</p>';
    view.appendChild(box);

    if (!isNurse) {
      $("appt-prev").addEventListener("click", function () { state.apptDate = shiftDate(state.apptDate, -1); renderAppts($("view")); });
      $("appt-next").addEventListener("click", function () { state.apptDate = shiftDate(state.apptDate, 1); renderAppts($("view")); });
      $("appt-today").addEventListener("click", function () { state.apptDate = todayISO(); renderAppts($("view")); });
      $("appt-date").addEventListener("change", function (e) {
        if (e.target.value) { state.apptDate = e.target.value; renderAppts($("view")); }
      });
    }
    loadAppts();
  }

  function loadAppts() {
    rpc("clinic_list_appointments", { p_token: state.token, p_date: state.apptDate }).then(function (res) {
      renderApptList(res);
    }).catch(function (e) {
      var box = $("appt-list");
      if (box) box.innerHTML = '<p class="msg msg-error">' + esc(errText(e)) + "</p>";
    });
  }

  function renderApptList(res) {
    var box = $("appt-list");
    if (!box) return;
    var list = (res && res.appointments) || [];
    var att = list.filter(function (a) { return a.status === "attended"; }).length;
    var miss = list.filter(function (a) { return a.status === "no_show"; }).length;
    var wait = list.filter(function (a) { return a.status === "booked"; }).length;
    if ($("appt-total")) {
      $("appt-total").textContent = arDigits(list.length);
      $("appt-att").textContent = arDigits(att);
      $("appt-miss").textContent = arDigits(miss);
      $("appt-wait").textContent = arDigits(wait);
    }
    box.innerHTML = "";
    if (!list.length) {
      box.innerHTML = '<p class="muted">مفيش مواعيد في اليوم ده.</p>';
      return;
    }
    list.forEach(function (a) {
      var st = APPT_STATUS[a.status] || [a.status, "pill-off"];
      var card = el("div", "appt" + (a.status === "canceled" ? " is-off" : ""));
      var html = '<div class="appt-top"><span class="appt-time">' + esc(a.time) + " – " + esc(a.end_time) + "</span>" +
        '<span class="pill ' + st[1] + '">' + esc(st[0]) + "</span></div>" +
        '<div class="appt-patient">' + esc(a.patient_name) + ' <span class="code-tag-sm">' + esc(a.file_code) + "</span>" +
          (a.room ? " · " + esc(a.room) : "") + "</div>" +
        '<div class="appt-meta">د. ' + esc(a.doctor_name) + (a.reason ? " · " + esc(a.reason) : "") + "</div>";
      if (a.status === "canceled" && a.cancel_reason) {
        html += '<div class="appt-note">اتلغى: ' + esc(a.cancel_reason) +
          (a.recorded_by_name ? " · " + esc(a.recorded_by_name) : "") + "</div>";
      }
      if (a.recorded_at && a.status !== "canceled") {
        html += '<div class="appt-done">اتسجل ' + fmtDateTime(a.recorded_at) +
          (a.recorded_by_name ? " · " + esc(a.recorded_by_name) : "") + "</div>";
      }
      if (a.can_record) {
        html += '<div class="appt-actions">' +
          '<button class="btn btn-primary btn-sm" type="button" data-act="attended">حضر</button>' +
          '<button class="btn btn-ghost btn-sm" type="button" data-act="no_show">غاب</button></div>';
      }
      if (a.can_cancel) {
        html += '<div class="appt-actions"><button class="btn btn-danger btn-sm" type="button" data-act="cancel">إلغاء الموعد</button></div>';
      }
      card.innerHTML = html;
      Array.prototype.forEach.call(card.querySelectorAll("button[data-act]"), function (b) {
        b.addEventListener("click", function () {
          var act = b.dataset.act;
          if (act === "cancel") openCancelAppt(a);
          else recordAtt(a, act);
        });
      });
      box.appendChild(card);
    });
  }

  function recordAtt(a, status) {
    var label = status === "attended" ? "حضور" : "غياب";
    var body = '<form>' +
      '<div class="info-grid" style="margin-bottom:12px">' +
        '<div class="info-cell"><span class="info-lbl">المريض</span><span class="info-val">' + esc(a.patient_name) + "</span></div>" +
        '<div class="info-cell"><span class="info-lbl">الموعد</span><span class="info-val">' + esc(a.time) + "</span></div>" +
      "</div>" +
      '<p class="muted">هيتسجل ' + esc(label) + ' باسمك وبالوقت الحقيقي، ومش هينفع يتغير بعد كده.</p>' +
      '<p class="msg" hidden></p>' +
      '<button class="btn btn-primary btn-block" type="submit">تأكيد ' + esc(label) + "</button></form>";
    openSheet("تسجيل " + label + " · " + a.patient_name, a.time + " · " + a.file_code, body, function (form) {
      return rpc("clinic_record_attendance", { p_token: state.token, p_appointment_id: a.id, p_status: status })
        .then(function (res) {
          if (!res || res.ok !== true) throw { message: (res && res.error) || "UNKNOWN" };
          toast("اتسجل");
          closeSheet();
          loadAppts();
        })
        .catch(function (e) {
          showMsg(form.querySelector(".msg"), errText(e));
          loadAppts();
          throw { message: "__handled" };
        });
    });
  }

  function openCancelAppt(a) {
    var body = '<form>' +
      '<p class="muted">الموعد ' + esc(a.time) + " · " + esc(a.patient_name) + "</p>" +
      '<label class="field"><span>سبب الإلغاء</span><input id="cancel-reason" type="text" maxlength="200" placeholder="مثال: المريض طلب تأجيل" required></label>' +
      '<p class="muted">الموعد مش بيتمسح — بيتحول «ملغي» ويفضل في السجل.</p>' +
      '<p class="msg" hidden></p>' +
      '<button class="btn btn-danger btn-block" type="submit">تأكيد الإلغاء</button></form>';
    openSheet("إلغاء موعد", a.patient_name + " · " + a.file_code, body, function (form) {
      var reason = ($("cancel-reason").value || "").trim();
      if (!reason) { showMsg(form.querySelector(".msg"), ERRORS.BAD_REASON); throw { message: "__handled" }; }
      return rpc("clinic_cancel_appointment", { p_token: state.token, p_appointment_id: a.id, p_reason: reason })
        .then(function (res) {
          if (!res || res.ok !== true) throw { message: (res && res.error) || "UNKNOWN" };
          toast("اتلغى");
          closeSheet();
          loadAppts();
        })
        .catch(function (e) {
          showMsg(form.querySelector(".msg"), errText(e));
          loadAppts();
          throw { message: "__handled" };
        });
    });
  }

  function openNewAppt() {
    var me = state.me;
    openSheet("موعد جديد", "بنحمّل المرضى…", '<p class="muted">لحظة…</p>', null);
    rpc("clinic_list_patients", { p_token: state.token, p_include_archived: false, p_search: null })
      .then(function (res) {
        var pats = (res && res.patients) || [];
        if (!pats.length) {
          openSheet("موعد جديد", "", '<p class="muted">مفيش مرضى مسجلين ليك لسه.</p>', null);
          return;
        }
        var opts = pats.map(function (p) {
          return '<option value="' + esc(p.id) + '">' + esc(p.full_name) + " · " + esc(p.file_code) +
            (p.room ? " · " + esc(p.room) : "") + "</option>";
        }).join("");
        var body = '<form>' +
          '<label class="field"><span>المريض</span><select id="ap-patient">' + opts + "</select></label>" +
          '<label class="field"><span>اليوم</span><input id="ap-date" type="date" value="' + todayISO() + '" required></label>' +
          '<label class="field"><span>الساعة</span><input id="ap-time" type="time" value="10:00" required></label>' +
          '<label class="field"><span>المدة</span><select id="ap-dur">' +
            '<option value="15">١٥ دقيقة</option><option value="20" selected>٢٠ دقيقة</option>' +
            '<option value="30">٣٠ دقيقة</option><option value="45">٤٥ دقيقة</option>' +
          "</select></label>" +
          '<label class="field"><span>السبب (اختياري)</span><input id="ap-reason" type="text" maxlength="200" placeholder="مثال: متابعة"></label>' +
          '<p class="muted">النظام بيرفض أي تعارض: نفس المريض أو نفس الدكتور في نفس الوقت.</p>' +
          '<p class="msg" hidden></p>' +
          '<button class="btn btn-primary btn-block" type="submit">حجز الموعد</button></form>';
        openSheet("موعد جديد", me.role === "doctor" ? "مواعيدك انت" : "لأي مريض", body, function (form) {
          var d = $("ap-date").value, t = $("ap-time").value;
          if (!d || !t) { showMsg(form.querySelector(".msg"), ERRORS.BAD_TIME); throw { message: "__handled" }; }
          return rpc("clinic_create_appointment", {
            p_token: state.token, p_patient_id: $("ap-patient").value,
            p_starts_local: d + " " + t, p_duration_min: parseInt($("ap-dur").value, 10),
            p_reason: ($("ap-reason").value || "").trim() || null
          }).then(function (res) {
            if (!res || res.ok !== true) throw { message: (res && res.error) || "UNKNOWN" };
            toast("اتحجز الموعد");
            closeSheet();
            state.apptDate = d;
            renderAppts($("view"));
          });
        });
      })
      .catch(function (e) { openSheet("موعد جديد", "", '<p class="msg msg-error">' + esc(errText(e)) + "</p>", null); });
  }

  // ---------------------------------------------------------------- الملخص وتسليم الوردية
  // ---------------------------------------------------------------- عن التطبيق
  function renderAbout(view) {
    var c = el("div", "card about-card");
    c.innerHTML =
      '<div class="about-head"><img class="brand-logo" src="logo-header.svg" alt="مركز الفرصة"></div>' +
      '<h2 class="about-name">مركز الفرصة</h2>' +
      '<p class="about-sub">تطبيق فريق المركز · الطب النفسي وعلاج الإدمان</p>' +
      '<div class="about-meta"><span>النسخة ١.١</span><span>أندرويد</span><span>مصر</span></div>' +
      '<div class="section-title">جوه التطبيق</div>' +
      '<ul class="about-list">' +
      "<li>كل واحد بيدخل بكوده وكلمة السر بتاعته، والصلاحيات محفوظة على السيرفر مش في الشاشة.</li>" +
      "<li>ملفات المرضى والملاحظات والأرشيف.</li>" +
      "<li>الوصفات والجرعات، وتسجيل الإعطاء مرة واحدة بوقته واسم اللي سجّله.</li>" +
      "<li>المواعيد وتسجيل الحضور والغياب.</li>" +
      "<li>تسليم الوردية من شيفت لشيفت باسم اللي سلّم واللي استلم.</li>" +
      "<li>ملخص المدير بأرقام المركز.</li>" +
      "</ul>" +
      '<p class="about-note">بيانات المركز محفوظة على سيرفر خاص، ومحدش بيشوف غير اللي مسموح له.</p>' +
      '<p class="about-note">للتواصل مع المركز: ' + arDigits("01018656173") + "</p>";
    view.appendChild(c);
  }

  function statCard(num, lbl) {
    return '<div class="stat"><span class="stat-num">' + arDigits(num == null ? 0 : num) + "</span>" +
      '<span class="stat-lbl">' + esc(lbl) + "</span></div>";
  }

  function snapBlock(snap) {
    if (!snap) return "";
    var a = snap.appointments_today || {}, d = snap.doses_today || {};
    var html = '<div class="snap">' +
      '<span>مواعيد: ' + arDigits(a.total || 0) + "</span>" +
      '<span>حضر: ' + arDigits(a.attended || 0) + "</span>" +
      '<span>غاب: ' + arDigits(a.no_show || 0) + "</span>" +
      '<span>جرعات اتعطت: ' + arDigits(d.given || 0) + " / " + arDigits(d.total || 0) + "</span>" +
      "</div>";
    return html;
  }

  function renderSummary(view) {
    var box = el("div");
    box.innerHTML = '<p class="muted">بنحسب الأرقام من قاعدة البيانات…</p>';
    view.appendChild(box);
    rpc("clinic_manager_summary", { p_token: state.token }).then(function (m) {
      var p = m.patients || {}, st = m.staff || {}, a = m.appointments_today || {}, d = m.doses_today || {};
      var html = "";
      html += '<div class="section-title">المرضى</div><div class="stats">' +
        statCard(p.active, "نشط") + statCard(p.archived, "في الأرشيف") + statCard(p.admitted_today, "دخلوا النهاردة") +
        "</div>";
      html += '<div class="section-title">الفريق</div><div class="stats">' +
        statCard(st.active, "مفعّل") + statCard(st.total, "الإجمالي") + statCard(m.notes_today, "ملاحظات النهاردة") +
        "</div>";
      html += '<div class="section-title">النهاردة</div><div class="stats">' +
        statCard(a.total, "مواعيد") + statCard(a.attended, "حضر") + statCard(a.no_show, "غاب") +
        statCard(a.waiting, "مستني") + statCard(d.given, "جرعات اتعطت") + statCard(d.pending, "جرعات مستنية") +
        "</div>";

      var docs = m.doctors || [];
      html += '<div class="section-title">الدكاترة</div>';
      if (!docs.length) html += '<p class="muted">مفيش دكاترة مفعّلين.</p>';
      else {
        html += '<div class="tbl-wrap"><table class="tbl"><thead><tr>' +
          "<th>الدكتور</th><th>مرضى</th><th>مواعيد</th><th>حضر</th><th>غاب</th></tr></thead><tbody>";
        docs.forEach(function (x) {
          html += "<tr><td>د. " + esc(x.doctor_name) + "</td><td>" + arDigits(x.patients) + "</td><td>" +
            arDigits(x.appts_today) + "</td><td>" + arDigits(x.attended) + "</td><td>" + arDigits(x.no_show) + "</td></tr>";
        });
        html += "</tbody></table></div>";
      }

      html += '<p class="muted" style="margin-top:10px">الأرقام دي محسوبة في السيرفر وقت الفتح: ' +
        fmtDateTime(m.generated_at) + "</p>";

      html += '<div class="section-title">تسليمات الوردية</div><div id="handover-list"><p class="muted">بنحمّل…</p></div>';
      box.innerHTML = html;
      var bstat = el("p", "muted");
      box.appendChild(bstat);
      rpc("clinic_backup_status", { p_token: state.token }).then(function (b) {
        if (b && b.last_taken_at) {
          bstat.textContent = "آخر نسخة احتياطية: " + fmtDateTime(b.last_taken_at) +
            " · النسخ المحفوظة: " + arDigits(b.count) +
            (b.daily_job ? " · النسخ اليومي شغّال" : " · النسخ اليومي متوقف");
        } else {
          bstat.textContent = "مفيش نسخة احتياطية لسه.";
        }
      }).catch(function () { bstat.textContent = ""; });
      loadHandovers();
    }).catch(function (e) {
      box.innerHTML = '<p class="msg msg-error">' + esc(errText(e)) + "</p>";
    });

    var btn = el("button", "btn btn-primary btn-block", "＋ تسليم وردية");
    btn.style.margin = "14px 0";
    btn.addEventListener("click", openHandover);
    view.appendChild(btn);
  }

  function renderShifts(view) {
    var btn = el("button", "btn btn-primary btn-block", "＋ تسليم وردية");
    btn.style.marginBottom = "14px";
    btn.addEventListener("click", openHandover);
    view.appendChild(btn);
    var box = el("div", "list");
    box.id = "handover-list";
    box.innerHTML = '<p class="muted">بنحمّل…</p>';
    view.appendChild(box);
    loadHandovers();
  }

  function loadHandovers() {
    rpc("clinic_list_handovers", { p_token: state.token, p_limit: 20 }).then(function (res) {
      var box = $("handover-list");
      if (!box) return;
      var list = (res && res.handovers) || [];
      if (!list.length) { box.innerHTML = '<p class="muted">مفيش تسليمات وردية لسه.</p>'; return; }
      box.innerHTML = "";
      list.forEach(function (h) {
        var card = el("div", "handover");
        var html = '<div class="handover-head"><span>' + esc(h.from_name) + " ← " + esc(h.to_name) + "</span>" +
          '<span class="muted-inline">' + fmtDateTime(h.created_at) + "</span></div>" +
          '<div class="handover-note">' + esc(h.note) + "</div>" +
          snapBlock(h.snapshot) +
          (h.acked_at
            ? '<div class="handover-ack">اتأكد الاستلام · ' + fmtDateTime(h.acked_at) + "</div>"
            : '<div class="handover-ack muted-inline">لسه متأكدش الاستلام</div>');
        card.innerHTML = html;
        if (h.can_ack) {
          var b = el("button", "btn btn-primary btn-sm btn-block", "تأكيد الاستلام");
          b.style.marginTop = "10px";
          b.addEventListener("click", function () {
            b.disabled = true;
            rpc("clinic_ack_handover", { p_token: state.token, p_handover_id: h.id })
              .then(function () { toast("اتأكد الاستلام"); loadHandovers(); })
              .catch(function (e) { showMsg(null, errText(e)); toast(errText(e)); b.disabled = false; });
          });
          card.appendChild(b);
        }
        box.appendChild(card);
      });
    }).catch(function (e) {
      var box = $("handover-list");
      if (box) box.innerHTML = '<p class="msg msg-error">' + esc(errText(e)) + "</p>";
    });
  }

  function openHandover() {
    openSheet("تسليم وردية", "بنحمّل الزمايل…", '<p class="muted">لحظة…</p>', null);
    rpc("clinic_list_receivers", { p_token: state.token }).then(function (res) {
      var recs = (res && res.receivers) || [];
      if (!recs.length) {
        openSheet("تسليم وردية", "", '<p class="muted">مفيش زميل تاني مفعّل تستلم منك الوردية.</p>', null);
        return;
      }
      var opts = recs.map(function (r) {
        return '<option value="' + esc(r.id) + '">' + esc(r.full_name) + " · " +
          (ROLE_LABEL[r.role] || esc(r.role)) + "</option>";
      }).join("");
      var body = '<form>' +
        '<label class="field"><span>الوردية رايحة لمين</span><select id="ho-to">' + opts + "</select></label>" +
        '<label class="field"><span>ملاحظات التسليم</span><textarea id="ho-note" maxlength="2000" ' +
          'placeholder="مثال: الجرعات كلها اتعطت، وفيه مريض مستني نتيجة تحليل" required></textarea></label>' +
        '<p class="muted">التسليم بيتسجل باسمك وباسم اللي استلم، ومعاه أرقام اللحظة دي من السيرفر. مش بيتعدل بعد كده.</p>' +
        '<p class="msg" hidden></p>' +
        '<button class="btn btn-primary btn-block" type="submit">تسليم</button></form>';
      openSheet("تسليم وردية", "الأرقام بتتاخد من قاعدة البيانات", body, function (form) {
        var note = ($("ho-note").value || "").trim();
        if (!note) { showMsg(form.querySelector(".msg"), ERRORS.EMPTY_NOTE); throw { message: "__handled" }; }
        return rpc("clinic_handover", { p_token: state.token, p_to_staff_id: $("ho-to").value, p_note: note })
          .then(function (res) {
            if (!res || res.ok !== true) throw { message: (res && res.error) || "UNKNOWN" };
            toast("اتسلمت الوردية");
            closeSheet();
            if (state.tab === "summary") render($("view"));
            else loadHandovers();
          });
      });
    }).catch(function (e) {
      openSheet("تسليم وردية", "", '<p class="msg msg-error">' + esc(errText(e)) + "</p>", null);
    });
  }

  // ---------------------------------------------------------------- الفريق
  function renderTeam(view) {
    var stats = el("div", "stats");
    stats.innerHTML =
      '<div class="stat"><span class="stat-num" id="stat-total">—</span><span class="stat-lbl">الفريق</span></div>' +
      '<div class="stat"><span class="stat-num" id="stat-active">—</span><span class="stat-lbl">مفعّل</span></div>' +
      '<div class="stat"><span class="stat-num" id="stat-off">—</span><span class="stat-lbl">موقوف</span></div>';
    view.appendChild(stats);

    var addBtn = el("button", "btn btn-primary btn-block", "＋ إضافة عضو");
    addBtn.style.marginBottom = "14px";
    addBtn.addEventListener("click", openAddStaff);
    view.appendChild(addBtn);

    var msg = el("p", "msg", ""); msg.hidden = true; msg.id = "team-msg";
    view.appendChild(msg);

    var list = el("div", "list"); list.id = "team-list";
    view.appendChild(list);
    loadStaff();
  }

  function loadStaff() {
    return rpc("clinic_list_staff", { p_token: state.token }).then(function (res) {
      state.staff = res.staff || [];
      var list = $("team-list");
      if (!list) return;
      list.innerHTML = "";
      var active = state.staff.filter(function (s) { return s.active; }).length;
      if ($("stat-total")) {
        $("stat-total").textContent = state.staff.length;
        $("stat-active").textContent = active;
        $("stat-off").textContent = state.staff.length - active;
      }
      state.staff.forEach(function (s) {
        var card = el("div", "member" + (s.active ? "" : " is-off"));
        var pills = '<span class="pill pill-role">' + (ROLE_LABEL[s.role] || esc(s.role)) + "</span>" +
          '<span class="pill">كود ' + esc(s.code) + "</span>" +
          '<span class="pill ' + (s.active ? "pill-on" : "pill-off") + '">' + (s.active ? "مفعّل" : "موقوف") + "</span>";
        if (!s.has_password) pills += '<span class="pill">من غير كلمة سر</span>';
        if (s.locked) pills += '<span class="pill pill-off">مقفول مؤقتًا</span>';

        card.innerHTML = '<div class="member-top"><div>' +
          '<p class="member-name">' + esc(s.full_name) + "</p>" +
          '<p class="member-sub">' + esc(s.job_title || ROLE_LABEL[s.role] || "") +
          " · آخر دخول: " + fmtDateTime(s.last_login_at) + "</p></div></div>" +
          '<div class="member-meta">' + pills + "</div>" +
          '<div class="member-actions">' +
          '<button class="btn btn-ghost btn-sm" data-act="edit" data-id="' + s.id + '">تعديل</button>' +
          '<button class="btn btn-ghost btn-sm" data-act="reset" data-id="' + s.id + '">كلمة سر جديدة</button>' +
          (s.active
            ? '<button class="btn btn-danger btn-sm" data-act="off" data-id="' + s.id + '">إيقاف</button>'
            : '<button class="btn btn-ghost btn-sm" data-act="on" data-id="' + s.id + '">تفعيل</button>') +
          "</div>";
        list.appendChild(card);
      });

      Array.prototype.forEach.call(list.querySelectorAll("button[data-act]"), function (b) {
        b.addEventListener("click", function () {
          var id = b.dataset.id, act = b.dataset.act;
          var member = state.staff.filter(function (x) { return x.id === id; })[0];
          if (act === "off" || act === "on") {
            var makeActive = act === "on";
            if (!makeActive && !confirm("تأكيد إيقاف حساب «" + member.full_name + "»؟")) return;
            b.disabled = true;
            rpc("clinic_set_active", { p_token: state.token, p_staff_id: id, p_active: makeActive })
              .then(function () { toast(makeActive ? "اتفعّل" : "اتوقف"); return loadStaff(); })
              .catch(function (e) { showMsg($("team-msg"), errText(e)); b.disabled = false; });
          } else if (act === "edit") { openEditStaff(member); }
          else { openResetPassword(member); }
        });
      });
    }).catch(function (e) { showMsg($("team-msg"), errText(e)); });
  }

  function openAddStaff() {
    var body = '<form>' +
      '<label class="field"><span>الاسم</span><input id="as-name" type="text" required></label>' +
      '<label class="field"><span>الكود (٦ أرقام)</span><input id="as-code" type="text" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" required autocapitalize="none" spellcheck="false"></label>' +
      '<label class="field"><span>الدور</span><select id="as-role"><option value="doctor">دكتور</option><option value="nurse">تمريض / مشرف</option><option value="manager">مدير</option></select></label>' +
      '<label class="field"><span>المسمى (اختياري)</span><input id="as-title" type="text"></label>' +
      '<label class="field"><span>كلمة السر (٨ حروف على الأقل)</span><span class="pw-wrap"><input id="as-pass" type="text" required autocapitalize="none" spellcheck="false"><button type="button" class="pw-toggle" id="as-gen">اقترح</button></span></label>' +
      '<p class="msg" hidden></p><button class="btn btn-primary btn-block" type="submit">إنشاء الحساب</button></form>';

    openSheet("إضافة عضو", "هيطلب منه يغيّر كلمة السر أول دخول", body, function () {
      return rpc("clinic_create_staff", {
        p_token: state.token, p_code: $("as-code").value.trim(), p_full_name: $("as-name").value.trim(),
        p_role: $("as-role").value, p_job_title: $("as-title").value.trim(), p_password: $("as-pass").value
      }).then(function (created) {
        closeSheet();
        toast("اتعمل: " + created.code + " / " + $("as-pass") ? "اتعمل الحساب" : "");
        var box = el("div", "card card-ok",
          '<h2 class="card-title">الحساب اتعمل</h2><p class="muted">سلّم البيانات دي للموظف.</p>' +
          '<div class="copy-row"><span class="copy-lbl">الكود</span><span class="copy-val">' + esc(created.code) + "</span></div>");
        $("view").insertBefore(box, $("view").firstChild.nextSibling);
        loadStaff();
      });
    });

    var gen = $("as-gen");
    if (gen) gen.addEventListener("click", function () { $("as-pass").value = genPassword(); });
  }

  function openEditStaff(member) {
    var opts = ["manager", "doctor", "nurse"].map(function (r) {
      return '<option value="' + r + '"' + (member.role === r ? " selected" : "") + ">" + ROLE_LABEL[r] + "</option>";
    }).join("");
    var body = '<form><label class="field"><span>الاسم</span><input id="ms-name" type="text" value="' + esc(member.full_name) + '" required></label>' +
      '<label class="field"><span>الدور</span><select id="ms-role">' + opts + "</select></label>" +
      '<label class="field"><span>المسمى</span><input id="ms-title" type="text" value="' + esc(member.job_title || "") + '"></label>' +
      '<p class="msg" hidden></p><button class="btn btn-primary btn-block" type="submit">حفظ</button></form>';
    openSheet("تعديل «" + member.full_name + "»", "", body, function () {
      return rpc("clinic_update_staff", {
        p_token: state.token, p_staff_id: member.id, p_full_name: $("ms-name").value.trim(),
        p_role: $("ms-role").value, p_job_title: $("ms-title").value.trim()
      }).then(function () { closeSheet(); toast("اتحفظ"); loadStaff(); });
    });
  }

  function openResetPassword(member) {
    var body = '<form><label class="field"><span>كلمة السر الجديدة (٨ حروف على الأقل)</span>' +
      '<span class="pw-wrap"><input id="mp-pass" type="text" required autocapitalize="none" spellcheck="false">' +
      '<button type="button" class="pw-toggle" id="mp-gen">اقترح</button></span></label>' +
      '<p class="muted">الجلسات المفتوحة للحساب ده هتتقفل، وهيتطلب منه يغيّرها أول دخول.</p>' +
      '<p class="msg" hidden></p><button class="btn btn-primary btn-block" type="submit">حفظ</button></form>';
    openSheet("كلمة سر جديدة", member.full_name, body, function () {
      var pass = $("mp-pass").value;
      return rpc("clinic_reset_password", { p_token: state.token, p_staff_id: member.id, p_password: pass })
        .then(function () { closeSheet(); toast("اتغيرت — سلّمها له: " + pass); loadStaff(); });
    });
    var gen = $("mp-gen");
    if (gen) gen.addEventListener("click", function () { $("mp-pass").value = genPassword(); });
  }

  // ---------------------------------------------------------------- السجل
  var ACTION_LABEL = {
    login_ok: "دخول", login_failed: "محاولة دخول فاشلة", login_locked: "محاولة على حساب مقفول",
    logout: "خروج", password_changed: "تغيير كلمة سر", password_change_failed: "محاولة تغيير كلمة سر فاشلة",
    password_reset: "تصفير كلمة سر", staff_created: "إضافة عضو", staff_updated: "تعديل عضو",
    staff_enabled: "تفعيل عضو", staff_disabled: "إيقاف عضو",
    patient_created: "تسجيل مريض", note_added: "إضافة ملاحظة", patient_archived: "أرشفة ملف"
  };

  function renderLog(view) {
    var msg = el("p", "msg", ""); msg.hidden = true; msg.id = "log-msg";
    var list = el("div", "list list-log"); list.id = "log-list";
    view.appendChild(msg); view.appendChild(list);
    rpc("clinic_audit_tail", { p_token: state.token, p_limit: 80 }).then(function (res) {
      list.innerHTML = "";
      (res.entries || []).forEach(function (row) {
        var who = row.actor_code ? " · " + row.actor_code : "";
        var target = row.target_code ? " ← " + row.target_code : "";
        list.appendChild(el("div", "log-row",
          '<span class="log-when">' + fmtDateTime(row.at) + "</span>" +
          '<span class="log-what">' + (ACTION_LABEL[row.action] || esc(row.action)) + esc(who) + esc(target) + "</span>"));
      });
      if (!list.children.length) list.innerHTML = '<p class="muted">السجل فاضي.</p>';
    }).catch(function (e) { showMsg(msg, errText(e)); });
  }

  // ---------------------------------------------------------------- الشيت (نافذة سفلية)
  var sheetRoot = null;
  function openSheet(title, sub, bodyHTML, onSubmit) {
    closeSheet();
    sheetRoot = el("div", "sheet");
    var box = el("div", "sheet-box");
    box.innerHTML = '<div class="sheet-head"><div><h2 class="sheet-title">' + esc(title) + "</h2>" +
      (sub ? '<p class="sheet-sub">' + esc(sub) + "</p>" : "") + "</div>" +
      '<button class="btn btn-ghost btn-sm" id="sheet-close" type="button">إغلاق</button></div>' +
      '<div id="sheet-body">' + bodyHTML + "</div>";
    sheetRoot.appendChild(box);
    $("modal-root").appendChild(sheetRoot);
    $("sheet-close").addEventListener("click", closeSheet);
    sheetRoot.addEventListener("click", function (e) { if (e.target === sheetRoot) closeSheet(); });

    var form = box.querySelector("#sheet-body form");
    if (form && onSubmit) {
      form.addEventListener("submit", function (ev) {
        ev.preventDefault();
        var btn = form.querySelector("button[type=submit]");
        var msg = form.querySelector(".msg");
        if (btn) btn.disabled = true;
        Promise.resolve().then(function () { return onSubmit(form); })
          .catch(function (e) {
            if (e && e.message === "__handled") { if (btn) btn.disabled = false; return; }
            showMsg(msg, errText(e));
            if (btn) btn.disabled = false;
          });
      });
    }
  }
  function closeSheet() {
    if (sheetRoot && sheetRoot.parentNode) sheetRoot.parentNode.removeChild(sheetRoot);
    sheetRoot = null;
  }

  // نسخ
  document.addEventListener("click", function (e) {
    var b = e.target.closest ? e.target.closest(".copy-btn") : null;
    if (!b) return;
    var node = $(b.dataset.copy);
    if (node) copyText(node.textContent);
  });

  boot();
})();
