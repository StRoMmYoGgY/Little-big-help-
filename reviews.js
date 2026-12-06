(() => {
  const WHATSAPP_NUMBER = '8801865383565';

  function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function renderStarsHtml(rating, accentColor = 'var(--gold-deep)') {
    const num = Math.min(5, Math.max(1, parseInt(rating, 10) || 5));
    let html = `<span class="star-row" style="color:${accentColor};" role="img" aria-label="${num} out of 5 stars">`;
    for (let i = 1; i <= 5; i++) {
      html += `<span class="${i <= num ? 'star-filled' : 'star-empty'}" aria-hidden="true">${i <= num ? '&#9733;' : '&#9734;'}</span>`;
    }
    html += '</span>';
    return html;
  }

  function formatDisplayDate(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
  }

  function initHeaderAndMobileNav() {
    const header = document.querySelector('.site-header');
    if (header) {
      const onScroll = () => header.classList.toggle('is-scrolled', window.scrollY > 12);
      window.addEventListener('scroll', onScroll, { passive: true });
      onScroll();
    }

    const drawer = document.getElementById('primary-navigation');
    const toggle = document.querySelector('.menu-toggle');
    if (drawer && toggle) {
      const closeNav = () => {
        drawer.classList.remove('is-open');
        toggle.setAttribute('aria-expanded', 'false');
      };
      const openNav = () => {
        drawer.classList.add('is-open');
        toggle.setAttribute('aria-expanded', 'true');
      };
      toggle.addEventListener('click', (e) => {
        e.stopPropagation();
        drawer.classList.contains('is-open') ? closeNav() : openNav();
      });
      drawer.querySelectorAll('a').forEach((link) => link.addEventListener('click', closeNav));
      document.addEventListener('click', (e) => {
        if (!drawer.contains(e.target) && !toggle.contains(e.target)) closeNav();
      });
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') closeNav();
      });
    }

    const yearNode = document.getElementById('current-year');
    if (yearNode) yearNode.textContent = String(new Date().getFullYear());
  }

  function applyLogoBrandAsset(brandAssets) {
    if (!brandAssets?.logo?.uploaded) return;
    const preferred = brandAssets.logo.webpUrl || brandAssets.logo.fallbackUrl;
    if (!preferred) return;
    document.querySelectorAll('img[data-brand-asset="logo"]').forEach((img) => {
      img.src = preferred;
    });
    const favicon = document.getElementById('site-favicon');
    if (favicon) {
      favicon.type = preferred.endsWith('.webp') ? 'image/webp' : 'image/png';
      favicon.href = preferred;
    }
  }

  async function isCurrentVisitorAdmin() {
    try {
      const headers = {};
      const token = sessionStorage.getItem('lbh_admin_token');
      if (token) headers['Authorization'] = `Bearer ${token}`;
      const res = await fetch('/api/auth/me', { headers, credentials: 'include' });
      if (!res.ok) return false;
      const data = await res.json();
      return Boolean(data.authenticated && data.user);
    } catch (_) {
      return false;
    }
  }

  function renderGooglePanel(google) {
    const syncPill = document.getElementById('google-sync-pill');
    const body = document.getElementById('google-dynamic-body');
    const readBtn = document.getElementById('btn-google-read');
    const writeBtn = document.getElementById('btn-google-write');
    if (!body) return;

    if (google?.reviewUrl) {
      if (readBtn) readBtn.href = google.reviewUrl;
      if (writeBtn) {
        writeBtn.href = google.reviewUrl;
        writeBtn.target = '_blank';
        writeBtn.rel = 'noopener noreferrer';
      }
    }

    if (google?.apiActive) {
      if (syncPill) syncPill.textContent = 'Live GBP API Connected';
      const ratingHtml = google.overallRating !== null
        ? `
          <div class="source-rating-banner">
            <div>
              <div class="source-score-big">${escapeHtml(String(google.overallRating))} / 5</div>
              <div style="margin-top:0.35rem;">${renderStarsHtml(Math.round(google.overallRating), '#FBBC05')}</div>
            </div>
            <div style="text-align:right;">
              <strong style="color:var(--forest);font-size:0.95rem;">${escapeHtml(String(google.totalReviewCount || 0))} Google Reviews</strong>
              <p style="font-size:0.8rem;color:var(--charcoal-soft);">Synced via Google Business Profile API</p>
            </div>
          </div>
        `
        : '';

      const reviewsHtml = Array.isArray(google.recentReviews) && google.recentReviews.length > 0
        ? `<div style="display:flex;flex-direction:column;gap:0.85rem;margin-top:0.85rem;">
            ${google.recentReviews.map((r) => `
              <div style="padding:0.9rem 1rem;background:var(--ivory);border:1px solid var(--border-hairline);border-radius:var(--radius-sm);">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;margin-bottom:0.35rem;">
                  <strong style="color:var(--forest);font-size:0.88rem;">${escapeHtml(r.authorName)}</strong>
                  ${renderStarsHtml(r.rating, '#FBBC05')}
                </div>
                ${r.comment ? `<p style="font-size:0.88rem;color:var(--charcoal);">${escapeHtml(r.comment)}</p>` : ''}
                ${r.createTime ? `<span style="font-size:0.76rem;color:var(--charcoal-soft);">${escapeHtml(formatDisplayDate(r.createTime))}</span>` : ''}
              </div>
            `).join('')}
          </div>`
        : '<p style="font-size:0.9rem;color:var(--charcoal-soft);margin-top:0.65rem;">Google Business Profile is connected. New customer reviews will appear here as they are published.</p>';

      body.innerHTML = ratingHtml + reviewsHtml;
      return;
    }

    // Graceful fallback when GBP OAuth API access is not granted yet (zero fake metrics)
    if (syncPill) {
      syncPill.textContent = google?.reviewUrl ? 'Google Profile Linked' : 'Pending GBP API Access';
    }
    body.innerHTML = `
      <p style="color: var(--charcoal-soft); font-size: 0.94rem; line-height: 1.65;">
        ${google?.reviewUrl
          ? 'Allora&rsquo;s Google Business Profile listing is linked below. Live review feed sync will activate automatically once Google Business Profile OAuth API credentials are connected on the server.'
          : 'Live Google Business Profile review syncing is awaiting authorised GBP API credentials. Use our verified Allora customer ledger below or open Google directly.'}
      </p>
    `;
  }

  function loadTrustpilotBootstrapAndWidget(trustpilot, widgetHost) {
    const widget = document.createElement('div');
    widget.className = 'trustpilot-widget';
    widget.setAttribute('data-locale', trustpilot.widgetLocale || 'en-US');
    widget.setAttribute('data-template-id', trustpilot.templateId);
    widget.setAttribute('data-businessunit-id', trustpilot.businessUnitId);
    widget.setAttribute('data-style-height', trustpilot.widgetHeight || '240px');
    widget.setAttribute('data-style-width', '100%');
    widget.setAttribute('data-theme', trustpilot.widgetTheme || 'light');

    if (trustpilot.profileUrl) {
      const a = document.createElement('a');
      a.href = trustpilot.profileUrl;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = 'Trustpilot';
      widget.appendChild(a);
    }

    widgetHost.innerHTML = '';
    widgetHost.appendChild(widget);
    widgetHost.classList.remove('is-hidden');

    const initEl = () => {
      try {
        if (window.Trustpilot && typeof window.Trustpilot.loadFromElement === 'function') {
          window.Trustpilot.loadFromElement(widget, true);
        }
      } catch (_) {}
    };

    if (window.Trustpilot) {
      initEl();
    } else if (!document.querySelector('script[src*="widget.trustpilot.com/bootstrap"]')) {
      const script = document.createElement('script');
      script.async = true;
      script.src = 'https://widget.trustpilot.com/bootstrap/v5/tp.widget.bootstrap.min.js';
      script.onload = initEl;
      document.head.appendChild(script);
    }
  }

  function renderTrustpilotPanel(trustpilot, isAdmin) {
    const grid = document.getElementById('external-sources-grid');
    const panel = document.getElementById('trustpilot-section');
    const syncPill = document.getElementById('trustpilot-sync-pill');
    const body = document.getElementById('trustpilot-dynamic-body');
    const widgetHost = document.getElementById('trustpilot-widget-host');
    const viewBtn = document.getElementById('btn-trustpilot-view');

    if (!panel || !body) return;

    if (!trustpilot?.configured) {
      if (!isAdmin) {
        panel.classList.add('is-hidden');
        grid?.classList.add('single-visible');
        return;
      }

      // Admin-only helpful notice when Trustpilot credentials are not yet configured
      grid?.classList.remove('single-visible');
      panel.classList.remove('is-hidden');
      if (syncPill) syncPill.textContent = 'Admin Preview Only';
      body.innerHTML = `
        <div class="trustpilot-admin-notice">
          <strong>Trustpilot Widget Hidden From Public Visitors</strong>
          <p style="margin-top:0.35rem;color:var(--charcoal-soft);">
            Enter your verified Trustpilot Profile URL, Business Unit ID, and TrustBox Template ID in
            <a href="/admin" style="text-decoration:underline;font-weight:700;color:var(--forest);">Admin &rarr; Portfolio &amp; Reputation</a>
            to publish the official TrustBox widget here.
          </p>
        </div>
      `;
      return;
    }

    grid?.classList.remove('single-visible');
    panel.classList.remove('is-hidden');

    if (trustpilot.profileUrl && viewBtn) {
      viewBtn.href = trustpilot.profileUrl;
      viewBtn.classList.remove('is-hidden');
    }

    let html = '';
    if (trustpilot.apiActive && trustpilot.trustScore !== null) {
      if (syncPill) syncPill.textContent = 'Trustpilot API Active';
      html += `
        <div class="source-rating-banner">
          <div>
            <div class="source-score-big">${escapeHtml(String(trustpilot.trustScore))} / 5</div>
            <div style="margin-top:0.35rem;">${renderStarsHtml(Math.round(trustpilot.trustScore), '#00B67A')}</div>
          </div>
          <div style="text-align:right;">
            <strong style="color:var(--forest);font-size:0.95rem;">${escapeHtml(String(trustpilot.totalReviewCount || 0))} Trustpilot Reviews</strong>
            <p style="font-size:0.8rem;color:var(--charcoal-soft);">Verified TrustScore (24h cached)</p>
          </div>
        </div>
      `;
    } else if (trustpilot.widgetConfigured) {
      if (syncPill) syncPill.textContent = 'Official TrustBox Active';
    } else {
      if (syncPill) syncPill.textContent = 'Trustpilot Linked';
      html += `<p style="color:var(--charcoal-soft);font-size:0.94rem;">View Allora&rsquo;s independent profile on Trustpilot using the official link below.</p>`;
    }

    body.innerHTML = html;

    if (trustpilot.widgetConfigured && widgetHost) {
      loadTrustpilotBootstrapAndWidget(trustpilot, widgetHost);
    }
  }

  function renderAlloraSummary(summary) {
    const el = document.getElementById('allora-overall-summary');
    if (!el) return;
    if (summary && summary.totalApproved > 0 && summary.averageRating !== null) {
      el.innerHTML = `
        <div style="display:inline-flex;align-items:center;gap:0.85rem;flex-wrap:wrap;">
          <strong style="font-family:var(--font-display);font-size:1.7rem;color:var(--forest);line-height:1;">
            ${escapeHtml(String(summary.averageRating))} / 5
          </strong>
          ${renderStarsHtml(Math.round(summary.averageRating))}
          <span>Based on ${escapeHtml(String(summary.totalApproved))} approved customer ${summary.totalApproved === 1 ? 'review' : 'reviews'}</span>
        </div>
      `;
    } else {
      el.textContent = 'Every customer review below is moderated for authenticity before appearing publicly.';
    }
  }

  async function loadFilteredAlloraReviews() {
    const category = document.getElementById('filter-review-category')?.value || 'all';
    const rating = document.getElementById('filter-review-rating')?.value || 'all';
    const grid = document.getElementById('allora-reviews-grid');
    const countLabel = document.getElementById('reviews-result-count');
    if (!grid) return;

    const params = new URLSearchParams();
    if (category && category !== 'all') params.set('category', category);
    if (rating && rating !== 'all') params.set('rating', rating);

    try {
      const res = await fetch(`/api/reviews?${params.toString()}`);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      if (!data.success) throw new Error(data.error || 'Failed');

      if (data.summary) renderAlloraSummary(data.summary);

      const reviews = Array.isArray(data.reviews) ? data.reviews : [];
      if (countLabel) {
        countLabel.textContent = `${reviews.length} ${reviews.length === 1 ? 'review' : 'reviews'} displayed`;
      }

      if (reviews.length === 0) {
        grid.innerHTML = `
          <div class="reviews-empty-card">
            <div>
              <h3>No Approved Reviews Match These Filters Yet</h3>
              <p>Only verified and administrator-approved reviews appear in this directory. Be the first to share your experience with Allora below.</p>
            </div>
            <a href="#submit-review" class="btn btn-primary">Share Your Experience</a>
          </div>
        `;
        return;
      }

      const cardsHtml = reviews.map((rev) => {
        const verifiedLine = rev.verifiedCustomer ? ' &middot; <span class="review-verified-text">Verified Customer</span>' : '';
        return `
          <article class="review-card">
            <div class="review-card-top">
              ${renderStarsHtml(rev.rating)}
            </div>
            <p class="review-meta-line">
              ${escapeHtml(rev.serviceCategory)}${verifiedLine}
            </p>
            <blockquote class="review-quote">&ldquo;${escapeHtml(rev.reviewText)}&rdquo;</blockquote>
            <div class="review-author-foot">
              <span class="review-author-name">${escapeHtml(rev.displayName || 'Allora Customer')}</span>
              <span class="review-date">${escapeHtml(formatDisplayDate(rev.createdAt))}</span>
            </div>
          </article>
        `;
      }).join('');

      grid.innerHTML = `<div class="reviews-grid-3">${cardsHtml}</div>`;
    } catch (err) {
      if (countLabel) countLabel.textContent = 'Reviews available via direct inquiry';
      grid.innerHTML = `
        <div class="reviews-empty-card">
          <div>
            <h3>Customer Reviews Unavailable Offline</h3>
            <p>Connect to the live Allora server to browse approved Firestore customer reviews or share your feedback directly via WhatsApp.</p>
          </div>
          <a href="https://wa.me/${WHATSAPP_NUMBER}" target="_blank" rel="noopener noreferrer" class="btn btn-primary">Message on WhatsApp</a>
        </div>
      `;
    }
  }

  function initStarPicker() {
    const hiddenInput = document.getElementById('rev-rating');
    const caption = document.getElementById('star-rating-caption');
    const buttons = Array.from(document.querySelectorAll('.star-pick-btn'));
    if (!hiddenInput || buttons.length === 0) return;

    const setRating = (val) => {
      const rating = Math.min(5, Math.max(1, parseInt(val, 10) || 5));
      hiddenInput.value = String(rating);
      buttons.forEach((btn) => {
        const btnVal = parseInt(btn.dataset.star, 10);
        btn.classList.toggle('is-selected', btnVal <= rating);
        btn.setAttribute('aria-checked', String(btnVal === rating));
      });
      if (caption) {
        caption.textContent = `${rating} / 5 ${rating === 1 ? 'Star' : 'Stars'}`;
      }
    };

    buttons.forEach((btn) => {
      btn.addEventListener('click', () => setRating(btn.dataset.star));
      btn.addEventListener('keydown', (e) => {
        const current = parseInt(btn.dataset.star, 10);
        if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
          e.preventDefault();
          const next = Math.min(5, current + 1);
          setRating(next);
          buttons[next - 1]?.focus();
        } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
          e.preventDefault();
          const prev = Math.max(1, current - 1);
          setRating(prev);
          buttons[prev - 1]?.focus();
        }
      });
    });
  }

  function initReviewSubmissionForm() {
    const form = document.getElementById('customer-review-form');
    const alertBox = document.getElementById('review-form-alert');
    const submitBtn = document.getElementById('btn-submit-review');
    const submitLabel = document.getElementById('submit-review-label');
    const confirmation = document.getElementById('review-confirmation');
    const confirmMsg = document.getElementById('review-confirm-message');
    const anotherBtn = document.getElementById('btn-submit-another-review');

    if (!form) return;

    const showErr = (msg) => {
      if (!alertBox) return;
      alertBox.textContent = msg;
      alertBox.classList.remove('is-hidden');
    };
    const clearErr = () => {
      if (!alertBox) return;
      alertBox.textContent = '';
      alertBox.classList.add('is-hidden');
    };

    anotherBtn?.addEventListener('click', () => {
      form.reset();
      const ratingInput = document.getElementById('rev-rating');
      if (ratingInput) ratingInput.value = '5';
      document.querySelectorAll('.star-pick-btn').forEach((b) => {
        b.classList.add('is-selected');
        b.setAttribute('aria-checked', String(b.dataset.star === '5'));
      });
      const caption = document.getElementById('star-rating-caption');
      if (caption) caption.textContent = '5 / 5 Stars';
      clearErr();
      confirmation?.classList.add('is-hidden');
      form.classList.remove('is-hidden');
    });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      clearErr();

      const payload = {
        customerName: document.getElementById('rev-name')?.value?.trim() || '',
        serviceCategory: document.getElementById('rev-category')?.value || 'Local Assistance',
        rating: parseInt(document.getElementById('rev-rating')?.value || '5', 10),
        reviewText: document.getElementById('rev-text')?.value?.trim() || '',
        contactInformation: document.getElementById('rev-contact')?.value?.trim() || '',
        displayPermission: Boolean(document.getElementById('rev-permission')?.checked),
        websiteUrl: document.getElementById('rev-website')?.value || ''
      };

      if (!payload.customerName) {
        showErr('Please enter your name before submitting.');
        document.getElementById('rev-name')?.focus();
        return;
      }
      if (!payload.reviewText || payload.reviewText.length < 5) {
        showErr('Please write at least 5 characters sharing your experience with Allora.');
        document.getElementById('rev-text')?.focus();
        return;
      }

      if (submitBtn) submitBtn.disabled = true;
      if (submitLabel) submitLabel.textContent = 'Submitting Review...';

      try {
        const res = await fetch('/api/reviews', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        const contentType = res.headers.get('content-type') || '';
        if (!contentType.includes('application/json')) {
          throw new Error('Server review endpoint unavailable in static hosting mode.');
        }

        const data = await res.json();
        if (!res.ok || !data.success) {
          throw new Error(data.error || 'Could not submit review. Please try again.');
        }

        if (confirmMsg) {
          confirmMsg.textContent = data.message ||
            'Thank you for sharing your experience with Allora! Your review has been received and will be published after verification.';
        }
        form.classList.add('is-hidden');
        confirmation?.classList.remove('is-hidden');
      } catch (err) {
        showErr(err.message || 'Unable to submit review right now. Please try again later.');
      } finally {
        if (submitBtn) submitBtn.disabled = false;
        if (submitLabel) submitLabel.textContent = 'Submit Customer Review';
      }
    });
  }

  async function initReputationSummary() {
    try {
      const [summaryRes, isAdmin] = await Promise.all([
        fetch('/api/reputation/summary'),
        isCurrentVisitorAdmin()
      ]);

      if (summaryRes.ok && (summaryRes.headers.get('content-type') || '').includes('application/json')) {
        const data = await summaryRes.json();
        if (data.success) {
          if (data.brandAssets) applyLogoBrandAsset(data.brandAssets);
          renderGooglePanel(data.google || {});
          renderTrustpilotPanel(data.trustpilot || {}, isAdmin);
          if (data.allora) renderAlloraSummary(data.allora);
        }
      }
    } catch (_) {
      renderGooglePanel({ integrationStatus: 'pending_setup' });
    }
  }

  function init() {
    initHeaderAndMobileNav();
    initStarPicker();
    initReviewSubmissionForm();
    document.getElementById('filter-review-category')?.addEventListener('change', loadFilteredAlloraReviews);
    document.getElementById('filter-review-rating')?.addEventListener('change', loadFilteredAlloraReviews);

    initReputationSummary();
    loadFilteredAlloraReviews();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
