/* مركز الفرصة · تطبيق الفريق — الخطوة 1: الحسابات والصلاحيات
   كل الصلاحيات بتتحقق على السيرفر (Postgres). الواجهة بتخفي بس، مش بتحمي. */
(function () {
  "use strict";

  var SUPABASE_URL = "https://qmfiptfvzcscxuxebssg.supabase.co";
  var SUPABASE_KEY = "sb_publishable_r1zlgbFbfMM1klkP-ro2FA_Nel-O9Dt";
  var TOKEN_KEY = "forsa_staff_token";

  var state = { token: null, me: null, staff: [] };

  // ---------- أدوات ----------
  function $(id) { return document.getElementById(id); }

  function toast(text) {
    var t = $("toast");
    t.textContent = text;
    t.hidden = false;
    clearTimeout(t._h);
    t._h = setTimeout(function () { t.hidden = true; }, 2600);
  }

  function showMsg(el, text, ok) {
    if (!text) { el.hidden = true; el.textContent = ""; return; }
    el.textContent = text;
    el.className = "msg " + (ok ? "msg-ok" : "msg-error");
    el.hidden = false;
  }

  var ERRORS = {
    BAD_CREDENTIALS: "الكود أو كلمة السر غلط.",
    LOCKED: "الحساب مقفول مؤقتًا بعد محاولات كتير. جرّب بعد ١٠ دقايق.",
    TOO_MANY_ATTEMPTS: "محاولات كتير من الشبكة دي. استنى ربع ساعة وجرّب تاني.",
    ACCOUNT_DISABLED: "الحساب موقوف. كلّم المدير.",
    UNAUTHENTICATED: "انتهت الجلسة. سجّل دخول تاني.",
    FORBIDDEN: "الإجراء ده للمدير بس.",
    CODE_TAKEN: "الكود ده مستخدم بالفعل. اختار كود تاني.",
    WEAK_PASSWORD: "كلمة السر لازم ٨ حروف على الأقل ومتكونش نفس الكود.",
    BAD_CODE: "الكود لازم من ٣ لـ٣٢ حرف إنجليزي أو رقم (وممكن . _ -).",
    BAD_ROLE: "الدور مش معروف.",
    BAD_NAME: "اكتب الاسم.",
    NOT_FOUND: "الحساب مش موجود.",
    CANNOT_DISABLE_SELF: "مش ممكن توقف حسابك انت.",
    CANNOT_DEMOTE_SELF: "مش ممكن تغيّر دورك انت.",
    BAD_OLD_PASSWORD: "كلمة السر الحالية غلط.",
    NETWORK: "مفيش اتصال بالسيرفر. اتأكد من النت وجرّب تاني."
  };

  function errText(e) {
    if (!e) return "حصل خطأ. جرّب تاني.";
    if (ERRORS[e.message]) return ERRORS[e.message];
    if (e.message && /^[A-Z_]+$/.test(e.message)) return "حصل خطأ (" + e.message + ").";
    return ERRORS[e.message] || "حصل خطأ. جرّب تاني.";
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
          err.status = res.status;
          err.detail = data;
          throw err;
        }
        return data;
      });
    }, function () {
      throw new Error("NETWORK");
    });
  }

  var ROLE_LABEL = { manager: "مدير", doctor: "دكتور", nurse: "تمريض" };

  function fmtDate(iso) {
    if (!iso) return "—";
    try {
      return new Date(iso).toLocaleString("ar-EG", {
        timeZone: "Africa/Cairo", day: "numeric", month: "short",
        hour: "numeric", minute: "2-digit"
      });
    } catch (e) { return iso; }
  }

  function genPassword() {
    var letters = "abcdefghjkmnpqrstuvwxyz";
    var upper = "ABCDEFGHJKMNPQRSTUVWXYZ";
    var digits = "23456789";
    var all = letters + upper + digits;
    var out = [upper[Math.floor(Math.random() * upper.length)]];
    for (var i = 0; i < 9; i++) out.push(all[Math.floor(Math.random() * all.length)]);
    out.push(digits[Math.floor(Math.random() * digits.length)]);
    return out.join("");
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { toast("اتنسخ"); },
        function () { toast("مش قادر أنسخ، اكتبه بإيدك"); });
    } else {
      toast("مش قادر أنسخ، اكتبه بإيدك");
    }
  }

  // ---------- الجلسة ----------
  function saveToken(t) {
    state.token = t;
    try { sessionStorage.setItem(TOKEN_KEY, t); } catch (e) {}
  }
  function clearSession() {
    state.token = null; state.me = null; state.staff = [];
    try { sessionStorage.removeItem(TOKEN_KEY); } catch (e) {}
    $("app-screen").hidden = true;
    $("login-screen").hidden = false;
  }

  function boot() {
    var saved = null;
    try { saved = sessionStorage.getItem(TOKEN_KEY); } catch (e) {}
    if (!saved) return;
    state.token = saved;
    rpc("clinic_me", { p_token: saved }).then(function (me) {
      state.me = me;
      enterApp();
    }).catch(function () {
      clearSession();
    });
  }

  // ---------- الدخول ----------
  $("login-form").addEventListener("submit", function (ev) {
    ev.preventDefault();
    var btn = $("login-btn");
    var code = $("login-code").value.trim();
    var pass = $("login-password").value;
    showMsg($("login-error"), "");
    if (!code || !pass) { showMsg($("login-error"), "اكتب الكود وكلمة السر."); return; }
    btn.disabled = true;
    btn.innerHTML = '<span class="spin"></span> بنتحقق…';
    rpc("clinic_login", { p_code: code, p_password: pass }).then(function (res) {
      if (!res || res.ok !== true) {
        showMsg($("login-error"), errText({ message: (res && res.error) || "BAD_CREDENTIALS" }));
        return;
      }
      saveToken(res.token);
      state.me = res.staff;
      $("login-password").value = "";
      enterApp();
    }).catch(function (e) {
      showMsg($("login-error"), errText(e));
    }).then(function () {
      btn.disabled = false;
      btn.textContent = "دخول";
    });
  });

  $("pw-toggle").addEventListener("click", function () {
    var f = $("login-password");
    var show = f.type === "password";
    f.type = show ? "text" : "password";
    this.textContent = show ? "إخفاء" : "إظهار";
  });

  $("logout-btn").addEventListener("click", function () {
    var t = state.token;
    clearSession();
    if (t) rpc("clinic_logout", { p_token: t }).catch(function () {});
  });

  // ---------- داخل التطبيق ----------
  function enterApp() {
    $("login-screen").hidden = true;
    $("app-screen").hidden = false;
    var me = state.me;
    $("me-name").textContent = me.full_name;
    $("me-role").textContent = ROLE_LABEL[me.role] || me.role;

    $("pw-banner").hidden = !me.must_change_password;

    if (me.role === "manager") {
      $("manager-view").hidden = false;
      $("staff-view").hidden = true;
      loadStaff();
    } else {
      $("manager-view").hidden = true;
      $("staff-view").hidden = false;
      $("staff-name").textContent = me.full_name;
      $("staff-code").textContent = me.code;
      $("staff-role").textContent = (ROLE_LABEL[me.role] || me.role) + (me.job_title ? " · " + me.job_title : "");
      $("staff-last").textContent = fmtDate(me.last_login_at);
    }
  }

  // تغيير كلمة السر
  $("pw-form").addEventListener("submit", function (ev) {
    ev.preventDefault();
    var btn = ev.target.querySelector("button");
    btn.disabled = true;
    rpc("clinic_change_password", {
      p_token: state.token,
      p_old_password: $("pw-old").value,
      p_new_password: $("pw-new").value
    }).then(function (res) {
      if (!res || res.ok !== true) {
        showMsg($("pw-msg"), errText({ message: (res && res.error) || "WEAK_PASSWORD" }));
        return;
      }
      showMsg($("pw-msg"), "اتغيرت. المرة الجاية ادخل بكلمة السر الجديدة.", true);
      $("pw-old").value = ""; $("pw-new").value = "";
      state.me.must_change_password = false;
      setTimeout(function () { $("pw-banner").hidden = true; }, 1800);
    }).catch(function (e) {
      showMsg($("pw-msg"), errText(e));
    }).then(function () { btn.disabled = false; });
  });

  // ---------- تابات المدير ----------
  var tabs = document.querySelectorAll(".tab");
  Array.prototype.forEach.call(tabs, function (tab) {
    tab.addEventListener("click", function () {
      Array.prototype.forEach.call(tabs, function (t) { t.classList.remove("is-on"); });
      tab.classList.add("is-on");
      ["team", "add", "log"].forEach(function (name) {
        $("tab-" + name).hidden = name !== tab.dataset.tab;
      });
      if (tab.dataset.tab === "log") loadLog();
    });
  });

  function loadStaff() {
    return rpc("clinic_list_staff", { p_token: state.token }).then(function (res) {
      state.staff = res.staff || [];
      renderStaff();
    }).catch(function (e) {
      if (e.message === "UNAUTHENTICATED" || e.message === "ACCOUNT_DISABLED") { clearSession(); toast(errText(e)); return; }
      showMsg($("team-msg"), errText(e));
    });
  }

  function renderStaff() {
    var list = $("team-list");
    list.innerHTML = "";
    var active = 0;
    state.staff.forEach(function (s) { if (s.active) active++; });
    $("stat-total").textContent = state.staff.length;
    $("stat-active").textContent = active;
    $("stat-off").textContent = state.staff.length - active;

    state.staff.forEach(function (s) {
      var el = document.createElement("div");
      el.className = "member" + (s.active ? "" : " is-off");

      var pills = '<span class="pill pill-role">' + (ROLE_LABEL[s.role] || s.role) + "</span>" +
        '<span class="pill">كود ' + esc(s.code) + "</span>" +
        '<span class="pill ' + (s.active ? "pill-on" : "pill-off") + '">' + (s.active ? "مفعّل" : "موقوف") + "</span>";
      if (!s.has_password) pills += '<span class="pill">من غير كلمة سر</span>';
      if (s.locked) pills += '<span class="pill pill-off">مقفول مؤقتًا</span>';

      el.innerHTML =
        '<div class="member-top"><div>' +
          '<p class="member-name">' + esc(s.full_name) + "</p>" +
          '<p class="member-sub">' + esc(s.job_title || ROLE_LABEL[s.role] || "") +
            " · آخر دخول: " + fmtDate(s.last_login_at) + "</p>" +
        "</div></div>" +
        '<div class="member-meta">' + pills + "</div>" +
        '<div class="member-actions">' +
          '<button class="btn btn-ghost btn-sm" data-act="edit" data-id="' + s.id + '">تعديل</button>' +
          '<button class="btn btn-ghost btn-sm" data-act="reset" data-id="' + s.id + '">كلمة سر جديدة</button>' +
          (s.active
            ? '<button class="btn btn-danger btn-sm" data-act="off" data-id="' + s.id + '">إيقاف</button>'
            : '<button class="btn btn-ghost btn-sm" data-act="on" data-id="' + s.id + '">تفعيل</button>') +
        "</div>";
      list.appendChild(el);
    });

    Array.prototype.forEach.call(list.querySelectorAll("button[data-act]"), function (b) {
      b.addEventListener("click", function () {
        var id = b.dataset.id;
        var act = b.dataset.act;
        var member = state.staff.filter(function (x) { return x.id === id; })[0];
        if (act === "off" || act === "on") {
          var makeActive = act === "on";
          if (!makeActive && !confirm("تأكيد إيقاف حساب «" + member.full_name + "»؟")) return;
          b.disabled = true;
          rpc("clinic_set_active", { p_token: state.token, p_staff_id: id, p_active: makeActive })
            .then(function () { toast(makeActive ? "اتفعّل" : "اتوقف"); return loadStaff(); })
            .catch(function (e) { showMsg($("team-msg"), errText(e)); b.disabled = false; });
        } else if (act === "edit") {
          openEdit(member);
        } else if (act === "reset") {
          openReset(member);
        }
      });
    });
  }

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  // ---------- إضافة عضو ----------
  $("gen-pw").addEventListener("click", function () {
    $("add-password").value = genPassword();
  });

  $("add-form").addEventListener("submit", function (ev) {
    ev.preventDefault();
    var btn = ev.target.querySelector("button[type=submit]");
    var payload = {
      p_token: state.token,
      p_code: $("add-code").value.trim(),
      p_full_name: $("add-name").value.trim(),
      p_role: $("add-role").value,
      p_job_title: $("add-title").value.trim(),
      p_password: $("add-password").value
    };
    showMsg($("add-msg"), "");
    btn.disabled = true;
    rpc("clinic_create_staff", payload).then(function (created) {
      $("created-name").textContent = created.full_name;
      $("created-code").textContent = created.code;
      $("created-password").textContent = payload.p_password;
      $("created-box").hidden = false;
      ev.target.reset();
      toast("اتعمل الحساب");
      loadStaff();
    }).catch(function (e) {
      showMsg($("add-msg"), errText(e));
    }).then(function () { btn.disabled = false; });
  });

  // ---------- السجل ----------
  var ACTION_LABEL = {
    login_ok: "دخول", login_failed: "محاولة دخول فاشلة", login_locked: "محاولة على حساب مقفول",
    logout: "خروج", password_changed: "تغيير كلمة سر", password_change_failed: "محاولة تغيير كلمة سر فاشلة",
    password_reset: "تصفير كلمة سر", staff_created: "إضافة عضو", staff_updated: "تعديل عضو",
    staff_enabled: "تفعيل عضو", staff_disabled: "إيقاف عضو"
  };

  function loadLog() {
    rpc("clinic_audit_tail", { p_token: state.token, p_limit: 60 }).then(function (res) {
      var list = $("log-list");
      list.innerHTML = "";
      (res.entries || []).forEach(function (row) {
        var el = document.createElement("div");
        el.className = "log-row";
        var who = row.actor_code ? " · " + row.actor_code : "";
        var target = row.target_code ? " ← " + row.target_code : "";
        el.innerHTML = '<span class="log-when">' + fmtDate(row.at) + "</span>" +
          '<span class="log-what">' + (ACTION_LABEL[row.action] || row.action) + esc(who) + esc(target) + "</span>";
        list.appendChild(el);
      });
      if (!list.children.length) {
        list.innerHTML = '<p class="muted">السجل فاضي.</p>';
      }
    }).catch(function (e) { showMsg($("log-msg"), errText(e)); });
  }

  // ---------- نافذة تعديل / كلمة سر ----------
  var modal = null;
  function openModal(title, bodyHTML, onSave) {
    closeModal();
    modal = document.createElement("div");
    modal.style.cssText = "position:fixed;inset:0;background:rgba(18,56,64,.45);z-index:50;display:flex;align-items:flex-end;justify-content:center;padding:0";
    var sheet = document.createElement("div");
    sheet.style.cssText = "background:#fff;width:100%;max-width:520px;border-radius:22px 22px 0 0;padding:20px 18px calc(20px + env(safe-area-inset-bottom));box-shadow:0 -10px 40px rgba(18,72,88,.25);max-height:88dvh;overflow:auto";
    sheet.innerHTML = '<h2 class="card-title" style="margin-top:0">' + esc(title) + "</h2>" + bodyHTML;
    modal.appendChild(sheet);
    document.body.appendChild(modal);
    modal.addEventListener("click", function (e) { if (e.target === modal) closeModal(); });
    var form = sheet.querySelector("form");
    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var btn = form.querySelector("button[type=submit]");
      btn.disabled = true;
      onSave(form).then(function () { closeModal(); }).catch(function (e) {
        showMsg(form.querySelector(".msg"), errText(e));
      }).then(function () { btn.disabled = false; });
    });
  }
  function closeModal() {
    if (modal && modal.parentNode) modal.parentNode.removeChild(modal);
    modal = null;
  }

  function openEdit(member) {
    var opts = ["manager", "doctor", "nurse"].map(function (r) {
      return '<option value="' + r + '"' + (member.role === r ? " selected" : "") + ">" + ROLE_LABEL[r] + "</option>";
    }).join("");
    openModal("تعديل «" + member.full_name + "»",
      '<form><label class="field"><span>الاسم</span><input id="m-name" type="text" value="' + esc(member.full_name) + '" required></label>' +
      '<label class="field"><span>الدور</span><select id="m-role">' + opts + "</select></label>" +
      '<label class="field"><span>المسمى</span><input id="m-title" type="text" value="' + esc(member.job_title || "") + '"></label>' +
      '<p class="msg" hidden></p><button class="btn btn-primary btn-block" type="submit">حفظ</button></form>',
      function (form) {
        return rpc("clinic_update_staff", {
          p_token: state.token,
          p_staff_id: member.id,
          p_full_name: $("m-name").value.trim(),
          p_role: $("m-role").value,
          p_job_title: $("m-title").value.trim()
        }).then(function () { toast("اتحفظ"); return loadStaff(); });
      });
  }

  function openReset(member) {
    openModal("كلمة سر جديدة لـ«" + member.full_name + "»",
      '<form><label class="field"><span>كلمة السر الجديدة (٨ حروف على الأقل)</span>' +
      '<span class="pw-wrap"><input id="m-pass" type="text" required autocapitalize="none" spellcheck="false">' +
      '<button type="button" class="pw-toggle" id="m-gen">اقترح</button></span></label>' +
      '<p class="muted">الجلسات المفتوحة للحساب ده هتتقفل، وهيتطلب منه يغيّرها أول دخول.</p>' +
      '<p class="msg" hidden></p><button class="btn btn-primary btn-block" type="submit">حفظ</button></form>',
      function (form) {
        return rpc("clinic_reset_password", {
          p_token: state.token, p_staff_id: member.id, p_password: $("m-pass").value
        }).then(function () {
          toast("اتغيرت — سلّمها له: " + $("m-pass").value);
          return loadStaff();
        });
      });
    var gen = $("m-gen");
    if (gen) gen.addEventListener("click", function () { $("m-pass").value = genPassword(); });
  }

  // نسخ
  document.addEventListener("click", function (e) {
    var b = e.target.closest ? e.target.closest(".copy-btn") : null;
    if (!b) return;
    var el = $(b.dataset.copy);
    if (el) copyText(el.textContent);
  });

  boot();
})();
