const langMeta={"en":{"label":"English","htmlLang":"en"},"zh":{"label":"简体中文","htmlLang":"zh-CN"},"zh-TW":{"label":"繁體中文","htmlLang":"zh-TW"},"ja":{"label":"日本語","htmlLang":"ja"},"ko":{"label":"한국어","htmlLang":"ko"},"ru":{"label":"Русский","htmlLang":"ru"},"es":{"label":"Español","htmlLang":"es"},"fr":{"label":"Français","htmlLang":"fr"},"de":{"label":"Deutsch","htmlLang":"de"}};
const i18nDict={"zh":{"brandName":"存档期","navHome":"首页","navAdvantages":"核心优势","navScenes":"通告现场","navNews":"平台动态","helpCenter":"帮助中心","enterWebCta":"进入网页版","choosePlatform":"选择使用端"},"zh-TW":{"brandName":"存檔期","navHome":"首頁","navAdvantages":"核心優勢","navScenes":"通告現場","navNews":"平台動態","helpCenter":"幫助中心","enterWebCta":"進入網頁版","choosePlatform":"選擇使用端"},"en":{"brandName":"CunDangQi","navHome":"Home","navAdvantages":"Features","navScenes":"Scenes","navNews":"Updates","helpCenter":"Help Center","enterWebCta":"Open Web App","choosePlatform":"Choose Platform"},"ja":{"brandName":"CunDangQi","navHome":"ホーム","navAdvantages":"主な機能","navScenes":"活用シーン","navNews":"最新情報","helpCenter":"ヘルプ","enterWebCta":"Web版へ","choosePlatform":"利用端末を選択"},"ko":{"brandName":"CunDangQi","navHome":"홈","navAdvantages":"핵심 기능","navScenes":"현장 스케줄","navNews":"업데이트","helpCenter":"고객센터","enterWebCta":"웹 버전 열기","choosePlatform":"플랫폼 선택"},"ru":{"brandName":"CunDangQi","navHome":"Главная","navAdvantages":"Преимущества","navScenes":"Сценарии","navNews":"Обновления","helpCenter":"Помощь","enterWebCta":"Открыть веб-версию","choosePlatform":"Выбрать платформу"},"es":{"brandName":"CunDangQi","navHome":"Inicio","navAdvantages":"Funciones","navScenes":"Escenas","navNews":"Novedades","helpCenter":"Ayuda","enterWebCta":"Abrir versión web","choosePlatform":"Elegir plataforma"},"fr":{"brandName":"CunDangQi","navHome":"Accueil","navAdvantages":"Atouts","navScenes":"Scènes","navNews":"Actualités","helpCenter":"Aide","enterWebCta":"Ouvrir la version Web","choosePlatform":"Choisir la plateforme"},"de":{"brandName":"CunDangQi","navHome":"Start","navAdvantages":"Vorteile","navScenes":"Einsätze","navNews":"Neuigkeiten","helpCenter":"Hilfe","enterWebCta":"Web-App öffnen","choosePlatform":"Plattform wählen"}};
    function toggleLangMenu() {
      const menu = document.getElementById('langMenu');
      const btn = document.getElementById('langBtn');
      const isHidden = menu.hasAttribute('hidden');
      if (isHidden) {
        menu.removeAttribute('hidden');
        btn.setAttribute('aria-expanded', 'true');
      } else {
        menu.setAttribute('hidden', '');
        btn.setAttribute('aria-expanded', 'false');
      }
    }

    function setLanguage(lang) {
      const code = i18nDict[lang] ? lang : 'zh';
      const dict = i18nDict[code];
      const meta = langMeta[code] || langMeta.zh;
      document.querySelector('header').lang = meta.htmlLang;
      document.querySelectorAll('[data-i18n]').forEach((el) => {
        const key = el.getAttribute('data-i18n');
        if (dict[key]) el.textContent = dict[key];
      });
      const labelEl = document.getElementById('langLabel');
      if (labelEl) labelEl.textContent = meta.label;
      document.querySelectorAll('[data-lang-opt]').forEach((btn) => {
        const opt = btn.getAttribute('data-lang-opt');
        if (opt === code) {
          btn.classList.add('bg-white/10');
        } else {
          btn.classList.remove('bg-white/10');
        }
      });
      document.querySelectorAll('[data-lang-check]').forEach((chk) => {
        const opt = chk.getAttribute('data-lang-check');
        if (opt === code) {
          chk.removeAttribute('hidden');
        } else {
          chk.setAttribute('hidden', '');
        }
      });
      try { localStorage.setItem('cundangqi_lang', code); } catch (e) {}
      const menu = document.getElementById('langMenu');
      if (menu) menu.setAttribute('hidden', '');
      const btn = document.getElementById('langBtn');
      if (btn) btn.setAttribute('aria-expanded', 'false');
    }

    document.addEventListener('click', (e) => {
      const menu = document.getElementById('langMenu');
      const btn = document.getElementById('langBtn');
      if (!menu || !btn || menu.hasAttribute('hidden')) return;
      if (!menu.contains(e.target) && !btn.contains(e.target)) {
        menu.setAttribute('hidden', '');
        btn.setAttribute('aria-expanded', 'false');
      }
    });

    (function initSavedLanguage() {
      try {
        const saved = localStorage.getItem('cundangqi_lang');
        if (saved && i18nDict[saved]) setLanguage(saved);
      } catch (e) {}
    })();

    let lastBrandTrigger = null;

    function toggleMobileMenu() {
      const drawer = document.getElementById('mobileNavDrawer');
      const btn = document.getElementById('mobileMenuBtn');
      if (!drawer || !btn) return;
      const isHidden = drawer.hasAttribute('hidden');
      if (isHidden) {
        drawer.removeAttribute('hidden');
        btn.setAttribute('aria-expanded', 'true');
      } else {
        drawer.setAttribute('hidden', '');
        btn.setAttribute('aria-expanded', 'false');
      }
    }

    function closeMobileMenu() {
      const drawer = document.getElementById('mobileNavDrawer');
      const btn = document.getElementById('mobileMenuBtn');
      if (drawer) drawer.setAttribute('hidden', '');
      if (btn) btn.setAttribute('aria-expanded', 'false');
    }

    function openModal(id, triggerEl) {
      lastBrandTrigger = triggerEl || document.activeElement;
      const m = document.getElementById(id);
      if (!m) return;
      m.removeAttribute('hidden');
      const closeBtn = m.querySelector('button[aria-label], a[href]');
      if (closeBtn) closeBtn.focus();
    }
    function closeModal(id) {
      const m = document.getElementById(id);
      if (!m) return;
      m.setAttribute('hidden', '');
      if (lastBrandTrigger && typeof lastBrandTrigger.focus === 'function') {
        lastBrandTrigger.focus();
        lastBrandTrigger = null;
      }
    }

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        ['launchModal', 'helpModal', 'articleModal', 'legalModal'].forEach((id) => {
          const el = document.getElementById(id);
          if (el && !el.hasAttribute('hidden')) closeModal(id);
        });
        closeMobileMenu();
        const langMenu = document.getElementById('langMenu');
        const langBtn = document.getElementById('langBtn');
        if (langMenu && !langMenu.hasAttribute('hidden')) {
          langMenu.setAttribute('hidden', '');
          if (langBtn) { langBtn.setAttribute('aria-expanded', 'false'); langBtn.focus(); }
        }
      }
    });


const siteHeader = document.querySelector(".site-header");
function syncHeaderScroll(){siteHeader.classList.toggle("is-scrolled", window.scrollY > 24);}
window.addEventListener("scroll", syncHeaderScroll, {passive:true});
syncHeaderScroll();
