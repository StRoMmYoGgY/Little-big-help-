(() => {
  const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const WHATSAPP_NUMBER = '8801865383565';

  // Header scroll elevation
  function initHeaderScroll() {
    const header = document.querySelector('.site-header');
    if (!header) return;

    const onScroll = () => {
      header.classList.toggle('is-scrolled', window.scrollY > 12);
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
  }

  // Mobile navigation drawer
  function initMobileNav() {
    const drawer = document.getElementById('primary-navigation');
    const toggle = document.querySelector('.menu-toggle');
    if (!drawer || !toggle) return;

    const closeNav = () => {
      drawer.classList.remove('is-open');
      toggle.setAttribute('aria-expanded', 'false');
      toggle.setAttribute('aria-label', 'Open navigation menu');
    };

    const openNav = () => {
      drawer.classList.add('is-open');
      toggle.setAttribute('aria-expanded', 'true');
      toggle.setAttribute('aria-label', 'Close navigation menu');
    };

    toggle.addEventListener('click', (e) => {
      e.stopPropagation();
      if (drawer.classList.contains('is-open')) {
        closeNav();
      } else {
        openNav();
      }
    });

    drawer.querySelectorAll('a').forEach((link) => {
      link.addEventListener('click', closeNav);
    });

    document.addEventListener('click', (event) => {
      if (!drawer.contains(event.target) && !toggle.contains(event.target)) {
        closeNav();
      }
    });

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') closeNav();
    });
  }

  // Smooth scrolling for internal anchors
  function initSmoothLinks() {
    document.querySelectorAll('a[href^="#"]').forEach((link) => {
      link.addEventListener('click', (event) => {
        const targetId = link.getAttribute('href');
        if (!targetId || targetId === '#') return;
        const target = document.querySelector(targetId);
        if (!target) return;

        event.preventDefault();
        target.scrollIntoView({
          behavior: prefersReducedMotion ? 'auto' : 'smooth',
          block: 'start'
        });
      });
    });
  }

  // Interactive Services category filter tabs & direct CTA pre-selection
  function initServicesInteraction() {
    const tabs = document.querySelectorAll('.filter-tab');
    const cards = document.querySelectorAll('.service-card');
    const serviceSelect = document.getElementById('form-service');
    const contactSection = document.getElementById('contact');

    function applyFilter(category) {
      tabs.forEach((tab) => {
        const active = tab.dataset.filter === category;
        tab.classList.toggle('is-active', active);
        tab.setAttribute('aria-selected', String(active));
      });

      cards.forEach((card) => {
        const matches = category === 'all' || card.dataset.category === category;
        card.classList.toggle('is-hidden', !matches);
      });
    }

    tabs.forEach((tab) => {
      tab.addEventListener('click', () => {
        applyFilter(tab.dataset.filter || 'all');
      });
    });

    // Footer service links also filter & scroll cleanly
    document.querySelectorAll('[data-footer-filter]').forEach((link) => {
      link.addEventListener('click', () => {
        applyFilter(link.dataset.footerFilter || 'all');
      });
    });

    // Service card CTA buttons pre-select category in inquiry form and scroll to contact
    document.querySelectorAll('[data-select-service]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const chosen = btn.dataset.selectService;
        if (serviceSelect && chosen) {
          serviceSelect.value = chosen;
          serviceSelect.dispatchEvent(new Event('change'));
        }

        // If confirmation view was showing, return to form
        const form = document.getElementById('service-request-form');
        const confirmation = document.getElementById('inquiry-confirmation');
        if (form && confirmation) {
          form.classList.remove('is-hidden');
          confirmation.classList.add('is-hidden');
        }

        if (contactSection) {
          contactSection.scrollIntoView({
            behavior: prefersReducedMotion ? 'auto' : 'smooth',
            block: 'start'
          });
          setTimeout(() => {
            document.getElementById('form-name')?.focus();
          }, prefersReducedMotion ? 10 : 350);
        }
      });
    });
  }

  // Interactive Blueprint Pricing Tabs & Service-to-Pricing Links
  function initPricingTabs() {
    const pricingTabs = document.querySelectorAll('[data-pricing-tab]');
    const pricingPanels = document.querySelectorAll('[data-pricing-panel]');
    if (!pricingTabs.length || !pricingPanels.length) return;

    function activatePricingCategory(category) {
      pricingTabs.forEach((tab) => {
        const isActive = tab.dataset.pricingTab === category;
        tab.classList.toggle('is-active', isActive);
        tab.setAttribute('aria-selected', String(isActive));
      });

      pricingPanels.forEach((panel) => {
        const isMatch = panel.dataset.pricingPanel === category;
        panel.classList.toggle('is-hidden', !isMatch);
      });
    }

    pricingTabs.forEach((tab) => {
      tab.addEventListener('click', () => {
        activatePricingCategory(tab.dataset.pricingTab || 'Personal Concierge');
      });
    });

    document.querySelectorAll('[data-view-pricing]').forEach((link) => {
      link.addEventListener('click', () => {
        const cat = link.dataset.viewPricing;
        if (cat) activatePricingCategory(cat);
      });
    });
  }

  // Build formatted WhatsApp summary message from form values
  function buildWhatsAppMessage(payload) {
    const lines = [
      `Hello Allora, I would like to submit an inquiry.`,
      ``,
      `Name: ${payload.customerName}`,
      `WhatsApp: ${payload.whatsappNumber}`,
      `Service Category: ${payload.serviceCategory}`
    ];

    if (payload.email) lines.push(`Email: ${payload.email}`);
    if (payload.location) lines.push(`Location: ${payload.location}`);
    if (payload.preferredDate) lines.push(`Preferred Date: ${payload.preferredDate}`);
    if (payload.urgency && payload.urgency !== 'Standard') lines.push(`Timing Priority: ${payload.urgency}`);
    if (payload.serviceCategory === 'Digital Solutions') {
      if (payload.businessName) lines.push(`Business Name: ${payload.businessName}`);
      if (payload.existingWebsite) lines.push(`Existing Website: ${payload.existingWebsite}`);
      if (payload.websiteType) lines.push(`Digital Focus: ${payload.websiteType}`);
      lines.push(`Maintenance Discussion: ${payload.includeMaintenance ? 'Requested' : 'Not requested'}`);
    }

    lines.push(``, `Task Description: ${payload.taskDescription}`);
    if (payload.additionalDetails) {
      lines.push(`Additional Details: ${payload.additionalDetails}`);
    }

    return lines.join('\n');
  }

  // Customer Inquiry Submission (Backend API + Firestore persistence with static-host WhatsApp fallback)
  function initInquiryForm() {
    const form = document.getElementById('service-request-form');
    const serviceSelect = document.getElementById('form-service');
    const digitalFields = document.getElementById('website-enquiry-fields');
    const feedback = document.getElementById('form-feedback');
    const submitBtn = document.getElementById('btn-submit-inquiry');
    const submitLabel = document.getElementById('submit-inquiry-label');
    const confirmation = document.getElementById('inquiry-confirmation');
    const confirmRefId = document.getElementById('confirm-ref-id');
    const confirmHeading = document.getElementById('confirm-heading');
    const confirmMessage = document.getElementById('confirm-message');
    const confirmWaLink = document.getElementById('confirm-whatsapp-link');
    const btnNewInquiry = document.getElementById('btn-new-inquiry');

    if (!form || !serviceSelect) return;

    const updateConditionalFields = () => {
      if (!digitalFields) return;
      const isDigital = serviceSelect.value === 'Digital Solutions';
      digitalFields.classList.toggle('is-hidden', !isDigital);
    };

    serviceSelect.addEventListener('change', updateConditionalFields);
    updateConditionalFields();

    const showFormError = (msg) => {
      if (!feedback) return;
      feedback.textContent = msg;
      feedback.classList.remove('is-hidden');
    };

    const clearFormError = () => {
      if (!feedback) return;
      feedback.textContent = '';
      feedback.classList.add('is-hidden');
    };

    if (btnNewInquiry) {
      btnNewInquiry.addEventListener('click', () => {
        form.reset();
        updateConditionalFields();
        clearFormError();
        confirmation?.classList.add('is-hidden');
        form.classList.remove('is-hidden');
        document.getElementById('form-name')?.focus();
      });
    }

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      clearFormError();

      const urgencyValue = document.getElementById('form-urgency')?.value?.trim() || 'Standard';
      const rawAdditional = document.getElementById('form-additional')?.value?.trim() || '';

      const payload = {
        customerName: document.getElementById('form-name')?.value?.trim() || '',
        whatsappNumber: document.getElementById('form-whatsapp')?.value?.trim() || '',
        email: document.getElementById('form-email')?.value?.trim() || '',
        serviceCategory: serviceSelect.value,
        location: document.getElementById('form-location')?.value?.trim() || '',
        preferredDate: document.getElementById('form-date')?.value?.trim() || '',
        urgency: urgencyValue,
        taskDescription: document.getElementById('form-details')?.value?.trim() || '',
        additionalDetails: rawAdditional,
        businessName: document.getElementById('form-biz-name')?.value?.trim() || '',
        existingWebsite: document.getElementById('form-website-url')?.value?.trim() || '',
        websiteType: document.getElementById('form-website-type')?.value?.trim() || '',
        includeMaintenance: Boolean(document.getElementById('form-maintenance')?.checked)
      };

      if (!payload.customerName) {
        showFormError('Please enter your name or business name.');
        document.getElementById('form-name')?.focus();
        return;
      }

      if (!payload.whatsappNumber || payload.whatsappNumber.length < 7) {
        showFormError('Please provide a valid WhatsApp number so we can confirm details and BDT pricing.');
        document.getElementById('form-whatsapp')?.focus();
        return;
      }

      if (!payload.taskDescription) {
        showFormError('Please provide a brief description of the task, business scope, or digital project you need.');
        document.getElementById('form-details')?.focus();
        return;
      }

      if (submitBtn) submitBtn.disabled = true;
      if (submitLabel) submitLabel.textContent = 'Submitting Inquiry...';

      const waUrl = `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(buildWhatsAppMessage(payload))}`;
      if (confirmWaLink) confirmWaLink.href = waUrl;

      try {
        const res = await fetch('/api/inquiries', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });

        const contentType = res.headers.get('content-type') || '';
        if (!contentType.includes('application/json')) {
          throw new Error('STATIC_HOST_FALLBACK');
        }

        const data = await res.json();
        if (!res.ok || !data.success) {
          throw new Error(data.error || 'Could not submit inquiry. Please try again.');
        }

        if (confirmRefId) confirmRefId.textContent = `Ref: ${data.inquiry.id}`;
        if (confirmHeading) confirmHeading.textContent = `Thank you, ${payload.customerName}. Your inquiry is confirmed.`;
        if (confirmMessage) {
          confirmMessage.textContent =
            'We have received your request and will review availability, scope, and itemised BDT pricing (with separated expenses) with you on WhatsApp before work begins.';
        }

        form.classList.add('is-hidden');
        confirmation?.classList.remove('is-hidden');
      } catch (err) {
        if (err.message === 'STATIC_HOST_FALLBACK' || err.name === 'TypeError') {
          // Graceful support when deployed statically (e.g. GitHub Pages) without the Express backend
          if (confirmRefId) confirmRefId.textContent = 'Direct Channel Ready';
          if (confirmHeading) confirmHeading.textContent = `Your request summary is ready, ${payload.customerName}.`;
          if (confirmMessage) {
            confirmMessage.textContent =
              'Click below to send your completed inquiry directly to our Allora coordinator on WhatsApp to confirm availability and separated BDT pricing.';
          }
          form.classList.add('is-hidden');
          confirmation?.classList.remove('is-hidden');
        } else {
          showFormError(err.message);
        }
      } finally {
        if (submitBtn) submitBtn.disabled = false;
        if (submitLabel) submitLabel.textContent = 'Submit Inquiry';
      }
    });
  }

  function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function renderStarsText(rating) {
    const num = Math.min(5, Math.max(1, parseInt(rating, 10) || 5));
    let html = `<span class="star-row" role="img" aria-label="${num} out of 5 stars">`;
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

  function applyBrandAssets(brandAssets) {
    if (!brandAssets) return;

    if (brandAssets.logo?.uploaded) {
      const preferredLogo = brandAssets.logo.webpUrl || brandAssets.logo.fallbackUrl;
      if (preferredLogo) {
        document.querySelectorAll('img[data-brand-asset="logo"]').forEach((img) => {
          img.src = preferredLogo;
          if (brandAssets.logo.width && brandAssets.logo.height) {
            img.setAttribute('data-natural-ratio', `${brandAssets.logo.width}/${brandAssets.logo.height}`);
          }
        });
        const favicon = document.getElementById('site-favicon');
        if (favicon) {
          favicon.type = preferredLogo.endsWith('.webp') ? 'image/webp' : 'image/png';
          favicon.href = preferredLogo;
        }
      }
    }

    if (brandAssets.banner?.uploaded) {
      const figure = document.getElementById('official-hero-banner-figure');
      const picture = document.getElementById('hero-banner-picture');
      const webpSource = document.getElementById('hero-banner-webp');
      const imgEl = document.getElementById('hero-banner-img');
      const fallback = document.getElementById('hero-banner-fallback');

      if (picture && imgEl) {
        const primaryUrl = brandAssets.banner.webpUrl || brandAssets.banner.fallbackUrl;
        const fallbackUrl = brandAssets.banner.fallbackUrl || primaryUrl;
        if (webpSource && brandAssets.banner.webpUrl) {
          const srcsetParts = [];
          if (brandAssets.banner.mobileWebpUrl) srcsetParts.push(`${brandAssets.banner.mobileWebpUrl} 960w`);
          srcsetParts.push(`${brandAssets.banner.webpUrl} ${brandAssets.banner.width || 1920}w`);
          webpSource.srcset = srcsetParts.join(', ');
          webpSource.sizes = '100vw';
        }
        imgEl.src = fallbackUrl;
        if (brandAssets.banner.width && brandAssets.banner.height) {
          imgEl.width = brandAssets.banner.width;
          imgEl.height = brandAssets.banner.height;
        }
        picture.classList.remove('is-hidden');
        fallback?.classList.add('is-hidden');
        figure?.classList.add('has-official-banner');
      }
    }
  }

  async function loadBrandAssetsStandalone() {
    try {
      const res = await fetch('/api/brand-assets');
      if (!res.ok) return;
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) return;
      const data = await res.json();
      if (data.success && data.assets) {
        applyBrandAssets(data.assets);
      }
    } catch (_) {
      // Static hosting without backend gracefully retains fallback assets
    }
  }

  async function loadRecentWork() {
    const grid = document.getElementById('recent-work-grid');
    if (!grid) return;

    try {
      const res = await fetch('/api/recent-work');
      if (!res.ok) return;
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) return;
      const data = await res.json();
      if (!data.success || !Array.isArray(data.items) || data.items.length === 0) return;

      grid.innerHTML = data.items.slice(0, 2).map((item, idx) => {
        const jobLabel = item.jobNumber || `JOB 0${idx + 1}`;
        const safeImg = item.imageUrl && (item.imageUrl.startsWith('https://') || item.imageUrl.startsWith('/') || item.imageUrl.startsWith('assets/'))
          ? `<div class="work-card-media"><img src="${escapeHtml(item.imageUrl)}" alt="${escapeHtml(item.title)}" loading="lazy" /></div>`
          : '';

        return `
          <article class="work-card" data-work-id="${escapeHtml(item.id || `job-0${idx + 1}`)}">
            ${safeImg}
            <div class="work-card-body">
              <div class="work-card-meta">
                <span>${escapeHtml(jobLabel)}</span>
                <span class="work-status-label">${escapeHtml(item.status || 'Completed')}</span>
              </div>
              <h3 class="work-card-title">${escapeHtml(item.title)}</h3>
              <p class="work-card-category">${escapeHtml(item.category)}</p>
              <p class="work-card-desc">${escapeHtml(item.description)}</p>
              <div class="work-card-foot">
                <span>Location: ${escapeHtml(item.location || 'Sylhet, Bangladesh')}</span>
                <span>Status: ${escapeHtml(item.status || 'Completed')}</span>
              </div>
            </div>
          </article>
        `;
      }).join('');
    } catch (_) {
      // Retain default HTML cards on static host
    }
  }

  async function loadHomeReputationPreview() {
    const strip = document.getElementById('home-reputation-strip');
    const container = document.getElementById('home-reviews-container');
    if (!strip && !container) return;

    try {
      const res = await fetch('/api/reputation/summary');
      if (!res.ok) return;
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) return;
      const data = await res.json();
      if (!data.success) return;

      if (data.brandAssets) applyBrandAssets(data.brandAssets);

      const chips = [];

      if (data.google?.apiActive && data.google.overallRating !== null) {
        chips.push(`
          <a href="reviews.html#google-reviews" class="rep-summary-chip">
            <div class="rep-chip-brand">
              <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
                <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"/>
                <path fill="#34A853" d="M12 24c3.3 0 6.08-1.09 8.1-2.96l-3.88-3.05c-1.09.73-2.49 1.16-4.22 1.16-3.24 0-5.99-2.19-6.97-5.14H1.02v3.14C3.05 21.2 7.24 24 12 24Z"/>
                <path fill="#FBBC05" d="M5.03 14.01c-.25-.74-.39-1.53-.39-2.34 0-.81.14-1.6.39-2.34V6.19H1.02A11.96 11.96 0 0 0 0 11.67c0 1.94.46 3.77 1.02 5.48l4.01-3.14Z"/>
                <path fill="#EA4335" d="M12 4.75c1.8 0 3.41.62 4.68 1.84l3.51-3.51C18.07 1.19 15.3 0 12 0 7.24 0 3.05 2.8 1.02 6.86l4.01 3.14c.98-2.95 3.73-5.25 6.97-5.25Z"/>
              </svg>
              <div>
                <span class="rep-chip-label">Google Reviews</span>
                <span class="rep-chip-score">${escapeHtml(String(data.google.overallRating))} / 5</span>
              </div>
            </div>
            <span class="rep-chip-count">${escapeHtml(String(data.google.totalReviewCount || 0))} reviews</span>
          </a>
        `);
      }

      if (data.trustpilot?.apiActive && data.trustpilot.trustScore !== null) {
        chips.push(`
          <a href="reviews.html#trustpilot-reviews" class="rep-summary-chip">
            <div class="rep-chip-brand">
              <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
                <rect width="24" height="24" rx="4" fill="#00B67A"/>
                <path fill="#FFFFFF" d="M12 4.5l2.18 6.4h6.72l-5.44 3.96 2.08 6.4L12 17.3l-5.54 3.96 2.08-6.4-5.44-3.96h6.72L12 4.5z"/>
              </svg>
              <div>
                <span class="rep-chip-label">Trustpilot</span>
                <span class="rep-chip-score">${escapeHtml(String(data.trustpilot.trustScore))} / 5</span>
              </div>
            </div>
            <span class="rep-chip-count">${escapeHtml(String(data.trustpilot.totalReviewCount || 0))} reviews</span>
          </a>
        `);
      }

      if (data.allora?.totalApproved > 0 && data.allora.averageRating !== null) {
        chips.push(`
          <a href="reviews.html#allora-reviews" class="rep-summary-chip">
            <div class="rep-chip-brand">
              <div>
                <span class="rep-chip-label">Allora Customer Reviews</span>
                <span class="rep-chip-score">${escapeHtml(String(data.allora.averageRating))} / 5</span>
              </div>
            </div>
            <span class="rep-chip-count">${escapeHtml(String(data.allora.totalApproved))} verified entries</span>
          </a>
        `);
      }

      if (strip) {
        if (chips.length > 0) {
          strip.innerHTML = chips.join('');
          strip.classList.remove('is-hidden');
        } else {
          strip.innerHTML = '';
          strip.classList.add('is-hidden');
        }
      }

      if (container && Array.isArray(data.allora?.latestReviews) && data.allora.latestReviews.length > 0) {
        const cardsHtml = data.allora.latestReviews.slice(0, 3).map((rev) => {
          const verifiedLabel = rev.verifiedCustomer ? ' &middot; <span class="review-verified-text">Verified Customer</span>' : '';
          return `
            <article class="review-card">
              <div class="review-card-top">
                ${renderStarsText(rev.rating)}
              </div>
              <p class="review-meta-line">
                ${escapeHtml(rev.serviceCategory)}${verifiedLabel}
              </p>
              <blockquote class="review-quote">&ldquo;${escapeHtml(rev.reviewText)}&rdquo;</blockquote>
              <div class="review-author-foot">
                <span class="review-author-name">${escapeHtml(rev.displayName || 'Allora Customer')}</span>
                <span class="review-date">${escapeHtml(formatDisplayDate(rev.createdAt))}</span>
              </div>
            </article>
          `;
        }).join('');

        container.innerHTML = `<div class="reviews-grid-3">${cardsHtml}</div>`;
      }
    } catch (_) {
      // Static fallback preserved without error
    }
  }

  function initYear() {
    const yearNode = document.getElementById('current-year');
    if (yearNode) yearNode.textContent = String(new Date().getFullYear());
  }

  function init() {
    initHeaderScroll();
    initMobileNav();
    initSmoothLinks();
    initServicesInteraction();
    initPricingTabs();
    initInquiryForm();
    loadBrandAssetsStandalone();
    loadRecentWork();
    loadHomeReputationPreview();
    initYear();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
