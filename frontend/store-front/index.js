"use strict";

const storefront = window.storefrontData;
if (!storefront || !Array.isArray(storefront.products) || !Array.isArray(storefront.categories)) {
  throw new Error("Storefront GET data is missing categories or products.");
}

function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[character]);
}

const safeExternalUrl = url => (/^https?:\/\//i.test(String(url || "").trim()) ? String(url).trim() : "#");
const imageAsset = image => {
  const val = String(image || "").trim();
  if (/^(https?:\/\/|\/|data:image\/)/i.test(val)) return val;
  return `../assets/${val || "brand-logo.jpg"}`;
};
const socialLinks = document.querySelector(".ah-social-links");
if (socialLinks) {
  socialLinks.innerHTML = storefront.settings.socialLinks.map(link => `
    <a class="ah-social-link" href="${escapeHTML(safeExternalUrl(link.url))}" target="_blank" rel="noopener noreferrer" aria-label="Follow Angeliz Cakes on ${escapeHTML(link.name)}">
      <img src="${escapeHTML(imageAsset(link.image))}" alt=""><span>${escapeHTML(link.name)}</span>
    </a>
  `).join("");
}
document.querySelectorAll(".nav-brand .brand-logo-img").forEach(image => {
  image.src = imageAsset(storefront.settings.logo);
});
document.querySelectorAll(".nav-brand .brand-title").forEach(title => {
  title.textContent = storefront.settings.brandName.toUpperCase();
});
document.querySelectorAll(".nav-brand .brand-subtitle").forEach(subtitle => {
  subtitle.textContent = storefront.settings.brandSubtitle;
});
if (storefront.settings.brandName) {
  document.title = `${storefront.settings.brandName} | Gourmet Bakeshop`;
  const footerCopy = document.querySelector(".footer-bottom p");
  if (footerCopy) {
    footerCopy.textContent = `© ${new Date().getFullYear()} ${storefront.settings.brandName}. All Rights Reserved | Sweetness made simple.`;
  }
}
const footerContact = document.querySelectorAll(".footer .contact-list li");
if (footerContact.length >= 4) {
  footerContact[0].textContent = storefront.contact.address;
  footerContact[1].textContent = storefront.settings.hours;
  footerContact[2].textContent = storefront.contact.phone;
  footerContact[3].textContent = storefront.contact.email;
}
const paymentGrid = document.querySelector(".payment-badges-grid");
if (paymentGrid) {
  paymentGrid.innerHTML = storefront.paymentMethods.filter(method => method.enabled).map(method => `
    <span class="payment-badge"><img src="${escapeHTML(imageAsset(method.image))}" alt=""><span>${escapeHTML(method.name)}</span></span>
  `).join("");
}

let heroFavButton = null;

function renderHomepage() {
  const categoryTabs = document.getElementById("menuCategoryTabs");
  const menuProducts = document.getElementById("menuProducts");
  const serviceCategoryTabs = document.getElementById("serviceCategoryTabs");
  const serviceRail = document.getElementById("serviceRail");
  const gallery = document.getElementById("gallerySixGrid");
  const locationCard = document.getElementById("locationCard");
  const testimonialCards = document.getElementById("testimonialCards");
  const testimonialStatus = document.getElementById("testimonialStatus");

  if (
    !categoryTabs
    || !menuProducts
    || !serviceCategoryTabs
    || !serviceRail
    || !gallery
    || !locationCard
    || !testimonialCards
    || !testimonialStatus
  ) {
    throw new Error("A homepage content container is missing.");
  }

  let activeMenuCategoryIndex = 0;
  let activeServiceCategoryIndex = 0;
  const MENU_PAGE_SIZE = 8;
  const SERVICE_PAGE_SIZE = 6;
  const FEEDBACK_PAGE_SIZE = 6;
  let activeMenuPage = 1;
  let activeServicePage = 1;
  let activeFeedbackPage = 1;

  function renderSectionPagination(anchorEl, key, totalItems, pageSize, currentPage, onPageChange) {
    if (!anchorEl) return;
    let bar = anchorEl.parentElement?.querySelector(`[data-sf-pager="${key}"]`);
    const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
    if (totalItems <= pageSize) {
      if (bar) bar.remove();
      return;
    }
    if (!bar) {
      bar = document.createElement("nav");
      bar.className = "sf-pagination-bar";
      bar.dataset.sfPager = key;
      bar.setAttribute("aria-label", `${key} pagination`);
      anchorEl.insertAdjacentElement("afterend", bar);
    }
    const safePage = Math.max(1, Math.min(totalPages, currentPage));
    const startItem = (safePage - 1) * pageSize + 1;
    const endItem = Math.min(totalItems, safePage * pageSize);
    bar.innerHTML = `
      <button type="button" class="sf-page-btn" data-sf-prev ${safePage <= 1 ? "disabled" : ""} aria-label="Previous page">Prev</button>
      <span class="sf-page-meta">Showing ${startItem}–${endItem} of ${totalItems} · Page ${safePage} / ${totalPages}</span>
      <button type="button" class="sf-page-btn" data-sf-next ${safePage >= totalPages ? "disabled" : ""} aria-label="Next page">Next</button>
    `;
    bar.querySelector("[data-sf-prev]")?.addEventListener("click", () => {
      if (safePage > 1) onPageChange(safePage - 1);
    });
    bar.querySelector("[data-sf-next]")?.addEventListener("click", () => {
      if (safePage < totalPages) onPageChange(safePage + 1);
    });
  }

  function renderMenuCategory(categoryIndex, page = 1) {
    if (categoryIndex !== activeMenuCategoryIndex) activeMenuPage = 1;
    activeMenuCategoryIndex = categoryIndex;
    if (!storefront.categories.length) {
      menuProducts.innerHTML = '<p class="catalog-status" role="status">No menu items are available yet.</p>';
      renderSectionPagination(menuProducts.closest(".side-scroll-shell") || menuProducts, "menu", 0, MENU_PAGE_SIZE, 1, () => {});
      return;
    }
    const category = storefront.categories[categoryIndex];
    if (!category) throw new RangeError(`Unknown menu category index: ${categoryIndex}`);

    categoryTabs.querySelectorAll(".menu-category-tab").forEach((tab, index) => {
      const selected = index === categoryIndex;
      tab.classList.toggle("is-active", selected);
      tab.setAttribute("aria-selected", String(selected));
      tab.tabIndex = selected ? 0 : -1;
    });

    const allowedCats = new Set((category.productCategories || [category.label]).map(c => String(c).toLowerCase()));
    const filteredProducts = storefront.products
      .filter(product => allowedCats.has(String(product.category || "").toLowerCase()) && product.available);
    const totalPages = Math.max(1, Math.ceil(filteredProducts.length / MENU_PAGE_SIZE));
    activeMenuPage = Math.max(1, Math.min(totalPages, Number(page) || 1));
    const pageSlice = filteredProducts.slice((activeMenuPage - 1) * MENU_PAGE_SIZE, activeMenuPage * MENU_PAGE_SIZE);
    menuProducts.setAttribute("aria-labelledby", `menu-tab-${categoryIndex}`);
    menuProducts.innerHTML = pageSlice
      .map(product => `
        <article class="menu-card home-product-card">
          <div class="home-product-image">
            <img src="${escapeHTML(imageAsset(product.image))}" alt="${escapeHTML(product.name)}" loading="lazy" decoding="async">
          </div>
          <div class="home-product-copy">
            <h3 class="card-title">${escapeHTML(product.name)}</h3>
            <div class="home-card-action-row">
              <div class="card-desc home-card-price" style="display:flex;flex-direction:column;align-items:flex-start;gap:2px;">
                <span style="font-weight:700;">Est. ${escapeHTML(product.price)}</span>
                ${product.originalPrice ? `<span style="text-decoration:line-through;opacity:0.65;font-size:0.82em;">${escapeHTML(product.originalPrice)}</span>` : ""}
                ${product.promoLabel ? `<span style="display:inline-block;padding:1px 7px;border-radius:999px;background:#fce4ec;color:#ad1457;font-size:0.74em;font-weight:700;">${escapeHTML(product.promoLabel)}</span>` : ""}
              </div>
              <button class="home-product-view" type="button" data-view-product="${escapeHTML(product.id)}">View</button>
            </div>
          </div>
        </article>
      `).join("") || '<p class="catalog-status" role="status">No menu items are available in this category.</p>';
    menuProducts.scrollLeft = 0;
    renderSectionPagination(menuProducts.closest(".side-scroll-shell") || menuProducts, "menu", filteredProducts.length, MENU_PAGE_SIZE, activeMenuPage, nextPage => {
      renderMenuCategory(activeMenuCategoryIndex, nextPage);
    });
  }

  categoryTabs.classList.toggle("is-scrollable", storefront.categories.length > 4);
  categoryTabs.innerHTML = storefront.categories.map((category, index) => `
    <button class="menu-category-tab${index === 0 ? " is-active" : ""}" id="menu-tab-${index}"
            type="button" role="tab" aria-controls="menuProducts" aria-selected="${index === 0}"
            tabindex="${index === 0 ? "0" : "-1"}" data-menu-category="${index}">
      ${escapeHTML(category.label)}
    </button>
  `).join("");
  categoryTabs.addEventListener("click", event => {
    if (!(event.target instanceof Element)) return;
    const tab = event.target.closest(".menu-category-tab");
    if (tab) renderMenuCategory(Number(tab.dataset.menuCategory));
  });
  categoryTabs.addEventListener("keydown", event => {
    if (!(event.target instanceof Element) || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
    const tabs = [...categoryTabs.querySelectorAll(".menu-category-tab")];
    const currentIndex = tabs.indexOf(event.target.closest(".menu-category-tab"));
    if (currentIndex < 0) return;
    event.preventDefault();
    const offset = event.key === "ArrowRight" ? 1 : -1;
    const nextIndex = (currentIndex + offset + tabs.length) % tabs.length;
    tabs[nextIndex].focus();
    renderMenuCategory(nextIndex);
  });
  renderMenuCategory(0);

  menuProducts.addEventListener("click", event => {
    if (!(event.target instanceof Element)) return;
    const opener = event.target.closest("[data-view-product]");
    if (!opener) return;
    const product = storefront.products.find(item => item.id === opener.dataset.viewProduct);
    if (!product) throw new RangeError(`Unknown product ID: ${opener.dataset.viewProduct}`);
    const image = opener.closest(".home-product-card")?.querySelector(".home-product-image img");
    if (!image) throw new Error(`Product ${product.id} is missing its menu image.`);
    document.dispatchEvent(new CustomEvent("storefront:show-product-detail", {
      detail: { product, imageUrl: image.src }
    }));
  });

  function renderServiceCategory(categoryIndex, page = 1) {
    if (categoryIndex !== activeServiceCategoryIndex) activeServicePage = 1;
    activeServiceCategoryIndex = categoryIndex;
    const category = storefront.serviceCategories[categoryIndex];
    if (!category) throw new RangeError(`Unknown package category index: ${categoryIndex}`);

    serviceCategoryTabs.querySelectorAll(".menu-category-tab").forEach((tab, index) => {
      const selected = index === categoryIndex;
      tab.classList.toggle("is-active", selected);
      tab.setAttribute("aria-selected", String(selected));
      tab.tabIndex = selected ? 0 : -1;
    });

    serviceRail.setAttribute("aria-labelledby", `service-tab-${categoryIndex}`);
    const categoryServices = storefront.services.filter(service => service.category === category.id);
    const totalPages = Math.max(1, Math.ceil(categoryServices.length / SERVICE_PAGE_SIZE));
    activeServicePage = Math.max(1, Math.min(totalPages, Number(page) || 1));
    const serviceSlice = categoryServices.slice((activeServicePage - 1) * SERVICE_PAGE_SIZE, activeServicePage * SERVICE_PAGE_SIZE);
    serviceRail.classList.toggle("is-single-package", serviceSlice.length === 1);
    const formatPaxText = raw => {
      const text = String(raw ?? "").trim();
      if (!text) return "";
      return /\bpax\b/i.test(text) ? text : `${text} pax`;
    };
    serviceRail.innerHTML = serviceSlice.map(service => {
      const paxText = formatPaxText(service.pax);
      return `
      <article class="home-service-card">
        <div class="home-package-image">
          <img src="${escapeHTML(imageAsset(service.image))}" alt="${escapeHTML(service.title)}" loading="lazy" decoding="async">
        </div>
        <div class="home-package-copy">
          <span class="home-package-label">${escapeHTML(category.label)}</span>
          <h3>${escapeHTML(service.title)}${paxText ? ` · ${escapeHTML(paxText)}` : ""}</h3>
          <div class="home-card-action-row">
            <p class="home-package-price">${service.originalPrice ? `<span style="text-decoration:line-through;opacity:0.6;font-size:0.85em;margin-right:6px;">${escapeHTML(service.originalPrice)}</span>` : ""}${escapeHTML(service.price || "Price to be confirmed")}${service.promoLabel ? ` <span style="display:inline-block;margin-left:4px;padding:1px 6px;border-radius:999px;background:#fce4ec;color:#ad1457;font-size:0.75em;font-weight:700;">${escapeHTML(service.promoLabel)}</span>` : ""}</p>
            <button class="home-package-view" type="button" data-view-package="${escapeHTML(service.id)}">View</button>
          </div>
        </div>
      </article>
    `;
    }).join("") || '<p class="catalog-status service-category-empty" role="status">No packages are available in this category yet.</p>';
    serviceRail.scrollLeft = 0;
    renderSectionPagination(serviceRail.closest(".side-scroll-shell") || serviceRail, "services", categoryServices.length, SERVICE_PAGE_SIZE, activeServicePage, nextPage => {
      renderServiceCategory(activeServiceCategoryIndex, nextPage);
    });
  }

  serviceCategoryTabs.classList.toggle("is-scrollable", storefront.serviceCategories.length > 4);
  serviceCategoryTabs.innerHTML = storefront.serviceCategories.map((category, index) => `
    <button class="menu-category-tab${index === 0 ? " is-active" : ""}" id="service-tab-${index}"
            type="button" role="tab" aria-controls="serviceRail" aria-selected="${index === 0}"
            tabindex="${index === 0 ? "0" : "-1"}" data-service-category="${index}">
      ${escapeHTML(category.label)}
    </button>
  `).join("");
  serviceCategoryTabs.addEventListener("click", event => {
    if (!(event.target instanceof Element)) return;
    const tab = event.target.closest(".menu-category-tab");
    if (tab) renderServiceCategory(Number(tab.dataset.serviceCategory));
  });
  serviceCategoryTabs.addEventListener("keydown", event => {
    if (!(event.target instanceof Element) || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
    const tabs = [...serviceCategoryTabs.querySelectorAll(".menu-category-tab")];
    const currentIndex = tabs.indexOf(event.target.closest(".menu-category-tab"));
    if (currentIndex < 0) return;
    event.preventDefault();
    const offset = event.key === "ArrowRight" ? 1 : -1;
    const nextIndex = (currentIndex + offset + tabs.length) % tabs.length;
    tabs[nextIndex].focus();
    renderServiceCategory(nextIndex);
  });
  renderServiceCategory(0);

  serviceRail.addEventListener("click", event => {
    if (!(event.target instanceof Element)) return;
    const opener = event.target.closest("[data-view-package]");
    if (!opener) return;
    const packageOffering = storefront.services.find(service => service.id === opener.dataset.viewPackage);
    if (!packageOffering) throw new RangeError(`Unknown package offering: ${opener.dataset.viewPackage}`);
    const image = opener.closest(".home-service-card")?.querySelector(".home-package-image img");
    if (!image) throw new Error(`Package offering ${packageOffering.id} is missing its image.`);
    document.dispatchEvent(new CustomEvent("storefront:show-service-package", {
      detail: { packageOffering, imageUrl: image.src, products: storefront.products }
    }));
  });

  if (!storefront.gallery.length) {
    gallery.innerHTML = '<p class="catalog-status" role="status">No portfolio images have been added yet.</p>';
  } else {
    const topItems = [];
    const bottomItems = [];
    storefront.gallery.forEach((item, index) => {
      if (index % 2 === 0) topItems.push(item);
      else bottomItems.push(item);
    });
    const renderRow = (items, rowOffset) => items.map((item, idx) => `
      <div class="gallery-slot interactive-card slot-size-${((idx + rowOffset) % 6) + 1}">
        <img src="${escapeHTML(imageAsset(item.image))}" alt="${escapeHTML(item.name)}" class="gallery-slot-img" loading="lazy" decoding="async">
        <div class="gallery-overlay">
          <span class="gallery-cat-label">${escapeHTML(item.name)}</span>
          <small>${escapeHTML(item.category)}</small>
        </div>
      </div>
    `).join("");

    const topDuration = Math.max(28, Math.round(topItems.length * 6));
    const bottomDuration = Math.max(32, Math.round((bottomItems.length || topItems.length) * 6.5));
    const topRowHtml = `<div class="gallery-page">${renderRow(topItems, 0)}</div>`;
    const bottomRowHtml = bottomItems.length
      ? `<div class="gallery-page">${renderRow(bottomItems, 3)}</div>`
      : "";

    gallery.innerHTML =
      `<div class="gallery-row-wrap"><div class="gallery-track gallery-track-left" style="--gallery-duration:${topDuration}s;">${topRowHtml}${topRowHtml}</div></div>` +
      (bottomRowHtml
        ? `<div class="gallery-row-wrap"><div class="gallery-track gallery-track-right" style="--gallery-duration:${bottomDuration}s;">${bottomRowHtml}${bottomRowHtml}</div></div>`
        : "");
    if ("IntersectionObserver" in window && !gallery.dataset.ioBound) {
      gallery.dataset.ioBound = "1";
      const galleryObserver = new IntersectionObserver(entries => {
        entries.forEach(entry => {
          gallery.classList.toggle("is-offscreen", !entry.isIntersecting);
        });
      }, { rootMargin: "160px 0px" });
      galleryObserver.observe(gallery);
    }
  }

  const branchCards = Array.isArray(storefront.locations) && storefront.locations.length
    ? storefront.locations
    : [storefront.location];
  locationCard.classList.toggle("single-location", branchCards.length <= 1);
  const resolveBranchMapUrl = branch => {
    const manual = String(branch?.mapUrl || "").trim();
    if (/^https?:\/\//i.test(manual)) return manual;
    const query = [branch?.name, branch?.address || branch?.description].filter(Boolean).join(" ").trim();
    return query ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}` : "";
  };
  locationCard.innerHTML = branchCards.map((branch, idx) => {
    const mapHref = resolveBranchMapUrl(branch);
    const descParts = [branch.description || branch.address, branch.hours ? `Hours: ${branch.hours}` : ""].filter(Boolean);
    return `
      <article class="branch-card interactive-card">
        <div class="branch-img-wrap">
          <img src="${escapeHTML(imageAsset(branch.image))}" alt="${escapeHTML(branch.name || "Angeliz Cakes")}" loading="lazy" decoding="async">
        </div>
        <div class="branch-content">
          <h3>${escapeHTML(branch.name || "Angeliz Cakes Bakery")}</h3>
          <p>${escapeHTML(descParts.join(" · "))}</p>
        </div>
        ${mapHref ? `<button class="btn btn-pink-hero full-width view-map-btn" type="button" data-branch-map-idx="${idx}">View Map</button>` : ""}
      </article>
    `;
  }).join("");

  locationCard.querySelectorAll(".view-map-btn").forEach(btn => {
    const idx = Number(btn.dataset.branchMapIdx);
    const branch = branchCards[idx];
    const mapHref = resolveBranchMapUrl(branch);
    if (mapHref) {
      btn.addEventListener("click", () => window.open(mapHref, "_blank", "noopener,noreferrer"));
    }
  });

  document.getElementById("aboutName").textContent = storefront.about.name;
  document.getElementById("aboutDescription").textContent = storefront.about.description;
  document.getElementById("aboutHours").textContent = storefront.about.hours;
  document.getElementById("aboutAvailability").textContent = storefront.about.availability;
  document.getElementById("aboutLocation").textContent = storefront.about.location;
  const aboutImage = document.getElementById("aboutImage");
  aboutImage.src = imageAsset(storefront.about.image);
  aboutImage.alt = `${storefront.about.name} bakery`;
  const locationSubtitle = document.querySelector("#locations .section-subtext");
  if (locationSubtitle) {
    locationSubtitle.textContent = branchCards.length > 1
      ? "Visit any of our Angeliz Cakes branches to explore our freshly baked cakes and pastries."
      : String(storefront.location.description || storefront.location.address || "").replace(/\.\s*offering\b.*$/i, ".").trim();
  }

  document.getElementById("contactCards").innerHTML = `
    <div class="contact-card-item">
      <div class="contact-icon" aria-hidden="true"><i class="fa-solid fa-headset"></i></div>
      <div><h4>Customer Support Hotline</h4><p>${escapeHTML(storefront.contact.phone)}</p></div>
    </div>
    <div class="contact-card-item">
      <div class="contact-icon" aria-hidden="true"><i class="fa-regular fa-paper-plane"></i></div>
      <div><h4>Inquiries &amp; Partnerships</h4><p>${escapeHTML(storefront.contact.email)}</p></div>
    </div>
    <div class="contact-card-item">
      <div class="contact-icon" aria-hidden="true"><i class="fa-solid fa-map-location-dot"></i></div>
      <div><h4>Main Hub &amp; Studio</h4><p>${escapeHTML(storefront.contact.address)}</p></div>
    </div>
  `;

  const contactForm = document.getElementById("contactForm");
  const contactStatus = document.getElementById("contactStatus");
  if (!contactForm || !contactStatus) throw new Error("The contact form is missing.");
  contactForm.addEventListener("submit", event => {
    event.preventDefault();
    const submitBtn = contactForm.querySelector('button[type="submit"]');
    if (submitBtn) submitBtn.disabled = true;
    const fields = new FormData(contactForm);
    const name = String(fields.get("name") || "").trim();
    const email = String(fields.get("email") || "").trim();
    const subject = String(fields.get("subject") || "Angeliz Cakes inquiry");
    const details = String(fields.get("details") || "").trim();
    contactStatus.textContent = "";
    window.storefrontApi.post("/api/storefront/inquiries", { name, email, subject, details })
      .then(() => {
        contactStatus.textContent = "Thank you! Your inquiry has been received. Our team will get back to you soon.";
        contactForm.reset();
      })
      .catch(error => {
        console.error("Could not save the storefront inquiry:", error);
        contactStatus.textContent = error?.message || "Your inquiry could not be sent. Please try again.";
      })
      .finally(() => {
        if (submitBtn) submitBtn.disabled = false;
      });
  });

  function renderFeedbacks(feedbacks, page = activeFeedbackPage) {
    const safeList = Array.isArray(feedbacks) ? feedbacks : [];
    const totalPages = Math.max(1, Math.ceil(safeList.length / FEEDBACK_PAGE_SIZE));
    activeFeedbackPage = Math.max(1, Math.min(totalPages, Number(page) || 1));
    const visibleFeedbacks = safeList.slice((activeFeedbackPage - 1) * FEEDBACK_PAGE_SIZE, activeFeedbackPage * FEEDBACK_PAGE_SIZE);
    testimonialCards.classList.toggle("is-single-review", visibleFeedbacks.length === 1);
    testimonialCards.innerHTML = visibleFeedbacks.map(feedback => {
    const safeRating = Math.max(0, Math.min(5, Math.round(Number(feedback.rating) || 0)));
    const stars = Array.from({ length: 5 }, (_, index) => (
      `<i class="fa-${index < safeRating ? "solid" : "regular"} fa-star" aria-hidden="true"></i>`
    )).join("");
    return `
      <article class="testimonial-card-stretched feedback-record">
        <div class="feedback-fields">
          <span class="feedback-name">${escapeHTML(feedback.name)}</span>
          <span class="feedback-rating-stars" role="img" aria-label="${safeRating} out of 5 stars">${stars}</span>
        </div>
        <p class="feedback-comment">${escapeHTML(feedback.comment)}</p>
      </article>
    `;
    }).join("");
    testimonialStatus.hidden = safeList.length > 0;
    testimonialStatus.textContent = safeList.length ? "" : "There are no customer reviews yet.";
    renderSectionPagination(testimonialCards, "feedbacks", safeList.length, FEEDBACK_PAGE_SIZE, activeFeedbackPage, nextPage => {
      renderFeedbacks(safeList, nextPage);
    });
  }

  renderFeedbacks(storefront.feedbacks);
  document.addEventListener("storefront:feedback-submitted", () => {
    window.storefrontApi.get("/api/storefront/reviews").then(renderFeedbacks).catch(error => {
      console.error("Could not reload homepage feedback.", error);
    });
  });

  window.angelizApplyLiveCatalogUpdate = function (nextData) {
    if (!nextData || typeof nextData !== "object") return;
    Object.assign(storefront, nextData);
    if (Array.isArray(storefront.categories) && storefront.categories.length) {
      const safeMenuIdx = Math.min(activeMenuCategoryIndex, storefront.categories.length - 1);
      categoryTabs.classList.toggle("is-scrollable", storefront.categories.length > 4);
      categoryTabs.innerHTML = storefront.categories.map((category, index) => `
        <button class="menu-category-tab${index === safeMenuIdx ? " is-active" : ""}" id="menu-tab-${index}"
                type="button" role="tab" aria-controls="menuProducts" aria-selected="${index === safeMenuIdx}"
                tabindex="${index === safeMenuIdx ? "0" : "-1"}" data-menu-category="${index}">
          ${escapeHTML(category.label)}
        </button>
      `).join("");
      renderMenuCategory(safeMenuIdx);
    }
    if (Array.isArray(storefront.serviceCategories) && storefront.serviceCategories.length) {
      const safeSvcIdx = Math.min(activeServiceCategoryIndex, storefront.serviceCategories.length - 1);
      serviceCategoryTabs.classList.toggle("is-scrollable", storefront.serviceCategories.length > 4);
      serviceCategoryTabs.innerHTML = storefront.serviceCategories.map((category, index) => `
        <button class="menu-category-tab${index === safeSvcIdx ? " is-active" : ""}" id="service-tab-${index}"
                type="button" role="tab" aria-controls="serviceRail" aria-selected="${index === safeSvcIdx}"
                tabindex="${index === safeSvcIdx ? "0" : "-1"}" data-service-category="${index}">
          ${escapeHTML(category.label)}
        </button>
      `).join("");
      renderServiceCategory(safeSvcIdx);
    }
    if (Array.isArray(storefront.feedbacks)) {
      renderFeedbacks(storefront.feedbacks);
    }
    const footerContactItems = document.querySelectorAll(".footer .contact-list li");
    if (footerContactItems.length >= 4 && storefront.contact && storefront.settings) {
      footerContactItems[0].textContent = storefront.contact.address;
      footerContactItems[1].textContent = storefront.settings.hours;
      footerContactItems[2].textContent = storefront.contact.phone;
      footerContactItems[3].textContent = storefront.contact.email;
    }
    const aboutLocEl = document.getElementById("aboutLocation");
    if (aboutLocEl && storefront.about?.location) aboutLocEl.textContent = storefront.about.location;
    const aboutHrsEl = document.getElementById("aboutHours");
    if (aboutHrsEl && storefront.about?.hours) aboutHrsEl.textContent = storefront.about.hours;
    const contactCardsEl = document.getElementById("contactCards");
    if (contactCardsEl && storefront.contact) {
      contactCardsEl.innerHTML = `
        <div class="contact-card-item">
          <div class="contact-icon" aria-hidden="true"><i class="fa-solid fa-headset"></i></div>
          <div><h4>Customer Support Hotline</h4><p>${escapeHTML(storefront.contact.phone)}</p></div>
        </div>
        <div class="contact-card-item">
          <div class="contact-icon" aria-hidden="true"><i class="fa-regular fa-paper-plane"></i></div>
          <div><h4>Inquiries &amp; Partnerships</h4><p>${escapeHTML(storefront.contact.email)}</p></div>
        </div>
        <div class="contact-card-item">
          <div class="contact-icon" aria-hidden="true"><i class="fa-solid fa-map-location-dot"></i></div>
          <div><h4>Main Hub &amp; Studio</h4><p>${escapeHTML(storefront.contact.address)}</p></div>
        </div>
      `;
    }
    if (typeof renderSearchResults === "function" && searchResults && !searchResults.hidden) {
      renderSearchResults();
    }
  };
}

if (document.getElementById("storefrontHome")) {
renderHomepage();

const cakeComparison = document.getElementById("baBox");
const cakeComparisonHandle = document.getElementById("baHandle");
const cakeBeforeLabel = document.getElementById("baLabelL");
const cakeAfterLabel = document.getElementById("baLabelR");

if (!cakeComparison || !cakeComparisonHandle || !cakeBeforeLabel || !cakeAfterLabel) {
  throw new Error("The cake comparison slider is missing required elements.");
}

let cakeComparisonPosition = 50;
let cakeComparisonPointer = null;

function setCakeComparisonPosition(value) {
  cakeComparisonPosition = Math.max(0, Math.min(100, value));
  const roundedPosition = Math.round(cakeComparisonPosition);
  cakeComparison.style.setProperty("--pos", cakeComparisonPosition.toFixed(2));
  cakeComparisonHandle.setAttribute("aria-valuenow", String(roundedPosition));
  cakeComparisonHandle.setAttribute(
    "aria-valuetext",
    roundedPosition >= 66
      ? "Mostly the before cake"
      : roundedPosition <= 34
        ? "Mostly the after cake"
        : "Halfway between before and after"
  );
  cakeBeforeLabel.classList.toggle("is-hidden", cakeComparisonPosition < 22);
  cakeAfterLabel.classList.toggle("is-hidden", cakeComparisonPosition > 78);
}

function setCakeComparisonFromPointer(clientX) {
  const bounds = cakeComparison.getBoundingClientRect();
  if (bounds.width <= 0) return;
  setCakeComparisonPosition(((clientX - bounds.left) / bounds.width) * 100);
}

cakeComparison.addEventListener("pointerdown", event => {
  if (!event.isPrimary || event.button !== 0) return;
  cakeComparisonPointer = event.pointerId;
  cakeComparison.classList.add("is-touched", "is-dragging");
  cakeComparison.setPointerCapture(event.pointerId);
  setCakeComparisonFromPointer(event.clientX);
});

cakeComparison.addEventListener("pointermove", event => {
  if (event.pointerId === cakeComparisonPointer) {
    setCakeComparisonFromPointer(event.clientX);
  }
});

function endCakeComparisonDrag(event) {
  if (event.pointerId !== cakeComparisonPointer) return;
  cakeComparisonPointer = null;
  cakeComparison.classList.remove("is-dragging");
}

cakeComparison.addEventListener("pointerup", endCakeComparisonDrag);
cakeComparison.addEventListener("pointercancel", endCakeComparisonDrag);

cakeComparisonHandle.addEventListener("keydown", event => {
  const step = event.shiftKey ? 10 : 2;
  let nextPosition;
  if (event.key === "ArrowLeft" || event.key === "ArrowDown") {
    nextPosition = cakeComparisonPosition - step;
  } else if (event.key === "ArrowRight" || event.key === "ArrowUp") {
    nextPosition = cakeComparisonPosition + step;
  } else if (event.key === "Home") {
    nextPosition = 0;
  } else if (event.key === "End") {
    nextPosition = 100;
  } else {
    return;
  }
  event.preventDefault();
  cakeComparison.classList.add("is-touched");
  setCakeComparisonPosition(nextPosition);
});

setCakeComparisonPosition(cakeComparisonPosition);

document.querySelectorAll("[data-scroll-target]").forEach(button => {
  button.addEventListener("click", () => {
    const track = document.getElementById(button.dataset.scrollTarget);
    const direction = Number(button.dataset.scrollDirection);
    if (!track || ![-1, 1].includes(direction)) {
      throw new Error("A horizontal rail control has an invalid target or direction.");
    }
    track.scrollBy({ left: direction * Math.max(track.clientWidth * 0.75, 240), behavior: "smooth" });
  });
});

const heroStage = document.getElementById("ahStage");
if (!heroStage) throw new Error("The hero carousel stage is missing.");

const heroWheel = document.getElementById("ahWheel");
const heroCaption = heroStage.parentElement.querySelector(".ah-cap-name");
const heroDotsContainer = heroStage.parentElement.querySelector(".ah-dots");
heroFavButton = heroStage.parentElement.querySelector(".ah-fav");

if (!heroWheel || !heroCaption || !heroDotsContainer) {
  throw new Error("The hero carousel is missing its wheel, caption, or indicators.");
}

if (!storefront.heroSlides.length) {
  heroCaption.textContent = "No featured products yet";
  heroDotsContainer.replaceChildren();
  if (heroFavButton) {
    delete heroFavButton.dataset.favProduct;
    heroFavButton.disabled = true;
  }
} else {
heroDotsContainer.replaceChildren(...storefront.heroSlides.map((_, idx) => {
  const dot = document.createElement("span");
  dot.className = idx === 0 ? "ah-dotbtn is-active" : "ah-dotbtn";
  return dot;
}));
const heroDots = [...heroDotsContainer.querySelectorAll(".ah-dotbtn")];

const heroItems = storefront.heroSlides.map((slide, index) => {
  const item = document.createElement("div");
  item.className = "ah-item";
  item.setAttribute("aria-hidden", "true");

  const image = document.createElement("img");
  image.src = imageAsset(slide.image);
  image.alt = slide.name;
  image.draggable = false;
  image.loading = index === 0 ? "eager" : "lazy";
  image.decoding = "async";
  if (index === 0) image.fetchPriority = "high";
  image.addEventListener("error", () => {
    if (!image.dataset.fallbackApplied) {
      image.dataset.fallbackApplied = "true";
      image.src = "../assets/brand-logo.jpg";
      return;
    }
    image.hidden = true;
    console.error(`Could not load the hero image for ${slide.name}.`);
  });

  item.append(image);
  heroStage.append(item);
  return item;
});

let activeHeroSlide = 0;
let heroWheelRotation = 0;
let heroWheelRadius = 0;
let heroAnimationFrame = 0;
const reduceHeroMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function renderHeroWheel() {
  heroWheel.style.transform = `rotate(${heroWheelRotation}deg)`;
  const angleStep = 360 / heroItems.length;
  const fadeRange = Math.max(1, angleStep * 0.86 - 4);

  heroItems.forEach((item, index) => {
    const angle = ((heroWheelRotation - index * angleStep + 180) % 360 + 360) % 360 - 180;
    const radians = angle * Math.PI / 180;
    const visibility = Math.max(0, Math.min(1, 1 - Math.max(0, Math.abs(angle) - 4) / fadeRange));
    const x = -heroWheelRadius * Math.cos(radians);
    const y = -heroWheelRadius * Math.sin(radians);
    const scale = 0.72 + 0.28 * visibility;

    item.style.transform = `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px) scale(${scale.toFixed(3)})`;
    item.style.opacity = visibility.toFixed(3);
    item.style.visibility = visibility < 0.01 ? "hidden" : "visible";
    item.style.zIndex = String(2 + Math.round(visibility * 10));
  });
}

function layoutHeroWheel() {
  heroWheelRadius = heroStage.offsetWidth / 2;
  heroStage.style.setProperty("--R", `${heroWheelRadius.toFixed(1)}px`);
  renderHeroWheel();
}

function showHeroSlide(index) {
  activeHeroSlide = (index + heroItems.length) % heroItems.length;
  const slide = storefront.heroSlides[activeHeroSlide];
  heroCaption.textContent = slide.name;
  heroStage.setAttribute("aria-label", slide.name);
  if (heroFavButton) {
    if (slide.productId) {
      heroFavButton.dataset.favProduct = slide.productId;
      const isFav = typeof window.storefrontFavorites?.isFavorite === "function"
        && window.storefrontFavorites.isFavorite(slide.productId);
      heroFavButton.setAttribute("aria-label", `${isFav ? "Remove" : "Favorite"} ${slide.name}`);
      heroFavButton.setAttribute("aria-pressed", String(isFav));
      const heartIcon = heroFavButton.querySelector("i");
      if (heartIcon) heartIcon.className = `fa-${isFav ? "solid" : "regular"} fa-heart`;
      heroFavButton.disabled = false;
    } else {
      delete heroFavButton.dataset.favProduct;
      heroFavButton.setAttribute("aria-label", slide.name);
      heroFavButton.disabled = true;
    }
  }
  heroDots.forEach((dot, dotIndex) => {
    dot.classList.toggle("is-active", dotIndex === activeHeroSlide);
  });
}

function animateHeroWheelTo(target) {
  window.cancelAnimationFrame(heroAnimationFrame);
  if (reduceHeroMotion) {
    heroWheelRotation = target;
    renderHeroWheel();
    return;
  }

  const from = heroWheelRotation;
  const started = performance.now();
  const duration = 1150;

  function tick(now) {
    const progress = Math.min(1, (now - started) / duration);
    const eased = progress < 0.5
      ? 4 * progress ** 3
      : 1 - Math.pow(-2 * progress + 2, 3) / 2;
    heroWheelRotation = from + (target - from) * eased;
    renderHeroWheel();
    if (progress < 1) heroAnimationFrame = window.requestAnimationFrame(tick);
  }

  heroAnimationFrame = window.requestAnimationFrame(tick);
}

function advanceHeroCarousel() {
  showHeroSlide(activeHeroSlide + 1);
  animateHeroWheelTo(heroWheelRotation + 360 / heroItems.length);
}

layoutHeroWheel();
showHeroSlide(0);

if ("ResizeObserver" in window) {
  const heroStageObserver = new ResizeObserver(layoutHeroWheel);
  heroStageObserver.observe(heroStage);
}
window.addEventListener("resize", layoutHeroWheel, { passive: true });

if (!reduceHeroMotion && storefront.heroSlides.length > 1) {
  window.setInterval(() => {
    if (!heroStage.isConnected || document.hidden) return;
    advanceHeroCarousel();
  }, 5000);
}
}

document.querySelectorAll("[data-horizontal-rail]").forEach(rail => {
  const controls = rail.querySelector("[data-rail-controls]");
  if (!controls) return;

  let idleTimer = 0;
  const resetIdleTimer = () => {
    window.clearTimeout(idleTimer);
    controls.classList.remove("is-idle");
    idleTimer = window.setTimeout(() => controls.classList.add("is-idle"), 5000);
  };

  ["pointerdown", "pointermove", "touchstart", "wheel", "scroll", "keydown"].forEach(eventName => {
    rail.addEventListener(eventName, resetIdleTimer, {
      passive: eventName !== "keydown",
      capture: eventName === "scroll"
    });
  });
  controls.addEventListener("focusin", resetIdleTimer);
  controls.addEventListener("focusout", resetIdleTimer);
  resetIdleTimer();
});
}

window.__storefrontInteractionsLoaded = true;
const navHeader = document.querySelector(".navbar");
const navMenu = document.getElementById("navMenu");
const navToggle = document.getElementById("navToggle");
const navSearchBox = document.getElementById("navSearchBox");
const navSearchToggle = document.getElementById("navSearchToggle");
const headerSearch = document.getElementById("headerSearch");
const searchResults = document.getElementById("searchResults");
const favoritesTrigger = document.getElementById("navFavIcon");
const favoritesOverlay = document.getElementById("favOverlay");
const favoritesList = document.getElementById("favItemsList");
const favoritesBadge = document.getElementById("favCount");
const profileTrigger = document.getElementById("profileIcon");
const favoritesStorageKey = "angeliz_header_favorites";

if (
  !navHeader || !navMenu || !navToggle || !navSearchBox || !navSearchToggle
  || !headerSearch || !searchResults || !favoritesTrigger || !favoritesOverlay
  || !favoritesList || !favoritesBadge || !profileTrigger
) {
  throw new Error("A header interaction element is missing.");
}

function setNavigationOpen(isOpen) {
  navMenu.classList.toggle("is-open", isOpen);
  navToggle.setAttribute("aria-expanded", String(isOpen));
  navToggle.setAttribute("aria-label", isOpen ? "Close navigation menu" : "Open navigation menu");
  navToggle.querySelector("i").className = isOpen ? "fa-solid fa-xmark" : "fa-solid fa-bars";
}

if (!window.__storefrontCoreHeaderBound) {
  navToggle.addEventListener("click", () => {
    const isOpening = !navMenu.classList.contains("is-open");
    if (isOpening) closeHeaderSearch();
    setNavigationOpen(isOpening);
  });

  navMenu.querySelectorAll("a.nav-link[href]").forEach(link => {
    link.addEventListener("click", () => setNavigationOpen(false));
  });
}

const sectionLinks = [...navMenu.querySelectorAll("a.nav-link[href]")]
  .map(link => ({
    link,
    section: document.getElementById(new URL(link.href, location.href).hash.slice(1))
  }))
  .filter(item => item.section);

function updateActiveNavigation() {
  const activeLine = navHeader.getBoundingClientRect().bottom + 40;
  let activeItem;
  sectionLinks.forEach(item => {
    if (item.section.isConnected && item.section.getBoundingClientRect().top <= activeLine) activeItem = item;
  });
  sectionLinks.forEach(({ link }) => {
    const active = activeItem && link === activeItem.link;
    link.classList.toggle("active", Boolean(active));
    if (active) link.setAttribute("aria-current", "location");
    else link.removeAttribute("aria-current");
  });
  navMenu.querySelectorAll(".nav-dropdown").forEach(dropdown => {
    const hasActiveChild = Boolean(dropdown.querySelector(".nav-sublink.active"));
    dropdown.querySelector(".nav-dropdown-toggle")?.classList.toggle("active", hasActiveChild);
  });
}

window.addEventListener("scroll", updateActiveNavigation, { passive: true });
window.addEventListener("resize", updateActiveNavigation);
window.addEventListener("hashchange", updateActiveNavigation);
document.addEventListener("storefront:view-changed", updateActiveNavigation);
updateActiveNavigation();

let favoritesStorageError = "";
function readStoredFavorites() {
  const productIds = new Set(storefront.products.map(product => product.id));
  if (Array.isArray(storefront.favorites) && storefront.favorites.length > 0) {
    favoritesStorageError = "";
    const dbFavs = [...new Set(storefront.favorites.filter(id => typeof id === "string" && productIds.has(id)))];
    localStorage.setItem(favoritesStorageKey, JSON.stringify(dbFavs));
    return dbFavs;
  }
  if (window.angelizAuthenticatedCustomer) {
    favoritesStorageError = "";
    localStorage.setItem(favoritesStorageKey, JSON.stringify([]));
    return [];
  }
  return [];
}

let favorites = readStoredFavorites();
function notifyFavoritesChanged() {
  if (heroFavButton && heroFavButton.dataset.favProduct) {
    const isFav = favorites.includes(heroFavButton.dataset.favProduct);
    heroFavButton.setAttribute("aria-pressed", String(isFav));
    const icon = heroFavButton.querySelector("i");
    if (icon) icon.className = `fa-${isFav ? "solid" : "regular"} fa-heart`;
  }
  document.dispatchEvent(new CustomEvent("storefront:favorites-changed", {
    detail: { favorites: [...favorites] }
  }));
}

let favoritesSaveChain = Promise.resolve();
async function saveFavorites(previousFavorites) {
  const snapshot = [...favorites];
  const run = async () => {
    try {
      const saved = await window.storefrontApi.post("/api/storefront/favorites", { productIds: snapshot });
      favorites = Array.isArray(saved) ? saved : (Array.isArray(saved?.productIds) ? saved.productIds : snapshot);
      localStorage.setItem(favoritesStorageKey, JSON.stringify(favorites));
      favoritesStorageError = "";
    } catch (error) {
      console.error("Could not save customer favorites.", error);
      if (Array.isArray(previousFavorites)) {
        favorites = [...previousFavorites];
      }
      favoritesStorageError = error?.message || "Favorite changes could not be saved.";
    }
    notifyFavoritesChanged();
  };
  favoritesSaveChain = favoritesSaveChain.then(run, run);
  return favoritesSaveChain;
}

function syncFavoritesBadge() {
  const isLoggedIn = Boolean(window.angelizAuthenticatedCustomer);
  const count = isLoggedIn ? favorites.length : 0;
  favoritesBadge.textContent = String(count);
  favoritesBadge.hidden = !isLoggedIn || count === 0;
}
window.__angelizSyncFavBadge = syncFavoritesBadge;

function renderFavorites() {
  syncFavoritesBadge();
  const storageNotice = favoritesStorageError
    ? `<p class="favorites-storage-message" role="status">${escapeHTML(favoritesStorageError)}</p>`
    : "";
  if (favorites.length === 0) {
    favoritesList.innerHTML = `${storageNotice}
      <div class="favorites-empty">
        <i class="fa-regular fa-heart" aria-hidden="true"></i>
        <strong>${favoritesStorageError ? "Favorites unavailable" : "No favorites yet"}</strong>
        <span>${favoritesStorageError ? "Please try again later." : "Save a treat you love and it will appear here."}</span>
      </div>`;
    return;
  }

  favoritesList.innerHTML = storageNotice + favorites.map(id => {
    const product = storefront.products.find(item => item.id === id);
    if (!product) return "";
    return `
      <article class="favorite-row">
        <span class="favorite-mark"><img src="${escapeHTML(imageAsset(product.image))}" alt=""></span>
        <div class="favorite-info"><strong>${escapeHTML(product.name)}</strong><span>${escapeHTML(product.price)}</span></div>
        <div class="favorite-actions">
          <a class="favorite-view" href="#menu" data-view-product="${escapeHTML(product.id)}">View</a>
          <button class="favorite-remove" type="button" data-remove-favorite="${escapeHTML(product.id)}">Remove</button>
        </div>
      </article>`;
  }).join("");
}

function renderSearchResults() {
  const query = headerSearch.value.trim().toLowerCase();
  searchResults.replaceChildren();
  if (!query) {
    searchResults.hidden = true;
    return;
  }

  const productMatches = (storefront.products || []).filter(product => (
    `${product.name || ""} ${product.category || ""} ${product.subCategory || ""} ${product.tag || ""} ${product.details?.description || ""}`
      .toLowerCase()
      .includes(query)
  ));
  const categoryLabels = new Map(
    (storefront.serviceCategories || []).map(c => [String(c.id || c.key || "").toLowerCase(), c.label || ""])
  );
  const packageMatches = (storefront.services || []).filter(service => {
    const catLabel = service.categoryLabel || categoryLabels.get(String(service.category || "").toLowerCase()) || service.category || "Package";
    const inclusionsText = Array.isArray(service.inclusions)
      ? service.inclusions.map(inc => (typeof inc === "string" ? inc : inc?.name || "")).join(" ")
      : "";
    return `${service.title || ""} ${catLabel} ${service.description || ""} ${service.pax || ""} ${inclusionsText}`
      .toLowerCase()
      .includes(query);
  });

  searchResults.hidden = false;
  if (productMatches.length === 0 && packageMatches.length === 0) {
    searchResults.classList.add("is-message");
    searchResults.textContent = "No matching treats or packages found.";
    return;
  }

  searchResults.classList.remove("is-message");
  productMatches.forEach(product => {
    const isFavorite = favorites.includes(product.id);
    const row = document.createElement("div");
    row.className = "search-result";
    row.setAttribute("role", "listitem");
    row.innerHTML = `
      <a class="search-result-details" href="#menu" data-view-product="${escapeHTML(product.id)}">
        <strong>${escapeHTML(product.name)}</strong>
        <span>${escapeHTML(product.category)} · ${escapeHTML(product.price)}</span>
      </a>
      <button class="search-favorite" type="button" data-toggle-favorite="${escapeHTML(product.id)}"
        aria-label="${isFavorite ? "Remove" : "Add"} ${escapeHTML(product.name)} ${isFavorite ? "from" : "to"} favorites"
        aria-pressed="${isFavorite}">
        <i class="fa-${isFavorite ? "solid" : "regular"} fa-heart" aria-hidden="true"></i>
      </button>`;
    searchResults.append(row);
  });

  packageMatches.forEach(service => {
    const catLabel = service.categoryLabel || categoryLabels.get(String(service.category || "").toLowerCase()) || "Package";
    const paxLabel = service.pax ? (/\bpax\b/i.test(String(service.pax)) ? String(service.pax) : `${service.pax} pax`) : "";
    const row = document.createElement("div");
    row.className = "search-result";
    row.setAttribute("role", "listitem");
    row.innerHTML = `
      <a class="search-result-details" href="#services" data-view-package="${escapeHTML(service.id)}">
        <strong>${escapeHTML(service.title)}${paxLabel ? ` · ${escapeHTML(paxLabel)}` : ""}</strong>
        <span>${escapeHTML(catLabel)} · ${escapeHTML(service.price || "Price to be confirmed")}</span>
      </a>`;
    searchResults.append(row);
  });
}

function toggleFavorite(productId) {
  if (!storefront.products.some(product => product.id === productId)) {
    throw new RangeError(`Unknown favorite product ID: ${productId}`);
  }
  const previousFavorites = [...favorites];
  favorites = favorites.includes(productId)
    ? favorites.filter(id => id !== productId)
    : [...favorites, productId];
  saveFavorites(previousFavorites).then(() => {
    renderFavorites();
    renderSearchResults();
  });
  renderFavorites();
  renderSearchResults();
  return favorites.includes(productId);
}

if (heroFavButton) {
  heroFavButton.addEventListener("click", () => {
    const prodId = heroFavButton.dataset.favProduct;
    if (prodId) toggleFavorite(prodId);
  });
}

window.storefrontFavorites = Object.freeze({
  isFavorite(productId) {
    return favorites.includes(productId);
  },
  toggle: toggleFavorite
});

function closeHeaderSearch(restoreFocus = false) {
  if (!navSearchBox.classList.contains("is-open")) return;
  navSearchBox.classList.remove("is-open");
  navSearchToggle.setAttribute("aria-expanded", "false");
  navSearchToggle.setAttribute("aria-label", "Open search");
  navHeader.classList.remove("search-expanded");
  searchResults.hidden = true;
  if (restoreFocus) navSearchToggle.focus();
}

if (!window.__storefrontCoreHeaderBound) {
  navSearchToggle.addEventListener("click", () => {
    if (navSearchBox.classList.contains("is-open")) {
      closeHeaderSearch();
      return;
    }
    navSearchBox.classList.add("is-open");
    navSearchToggle.setAttribute("aria-expanded", "true");
    navSearchToggle.setAttribute("aria-label", "Close search");
    navHeader.classList.add("search-expanded");
    headerSearch.focus();
    renderSearchResults();
  });
} else {
  navSearchToggle.addEventListener("click", () => {
    if (navSearchBox.classList.contains("is-open")) renderSearchResults();
  });
}
headerSearch.addEventListener("input", renderSearchResults);
[favoritesList, searchResults].forEach(container => {
  container.addEventListener("click", event => {
    if (!(event.target instanceof Element)) return;
    const pkgLink = event.target.closest("a[data-view-package]");
    if (pkgLink) {
      event.preventDefault();
      event.stopPropagation();
      const packageOffering = (storefront.services || []).find(item => item.id === pkgLink.dataset.viewPackage);
      if (!packageOffering) return;
      closePanel(favoritesOverlay);
      closeHeaderSearch();
      const rawImg = String(packageOffering.image || "").trim();
      const imageUrl = /^(https?:\/\/|\/|data:image\/)/i.test(rawImg)
        ? rawImg
        : new URL(imageAsset(rawImg || "brand-logo.jpg"), document.baseURI).href;
      document.dispatchEvent(new CustomEvent("storefront:show-service-package", {
        detail: { packageOffering, imageUrl, products: storefront.products }
      }));
      return;
    }
    const link = event.target.closest("a[data-view-product]");
    if (!link) return;
    event.preventDefault();
    event.stopPropagation();
    const product = storefront.products.find(item => item.id === link.dataset.viewProduct);
    if (!product) throw new RangeError(`Unknown product ID: ${link.dataset.viewProduct}`);
    closePanel(favoritesOverlay);
    closeHeaderSearch();
    document.dispatchEvent(new CustomEvent("storefront:show-product-detail", {
      detail: { product, imageUrl: new URL(imageAsset(product.image), document.baseURI).href }
    }));
  });
});
if (!window.__storefrontCoreHeaderBound) {
  navSearchBox.addEventListener("focusout", event => {
    if (event.relatedTarget instanceof Node && !navSearchBox.contains(event.relatedTarget)) {
      closeHeaderSearch();
    }
  });
  headerSearch.addEventListener("keydown", event => {
    if (event.key !== "Escape") return;
    headerSearch.value = "";
    renderSearchResults();
    closeHeaderSearch(true);
  });
  document.addEventListener("pointerdown", event => {
    if (navSearchBox.classList.contains("is-open") && !navSearchBox.contains(event.target)) {
      closeHeaderSearch();
    }
  });
}

let lastPanelTrigger = null;
function openPanel(panel, trigger) {
  window.__angelizCloseHeaderPanels?.(panel);
  lastPanelTrigger = trigger;
  panel.classList.add("is-open");
  panel.setAttribute("aria-hidden", "false");
  trigger.setAttribute("aria-expanded", "true");
  document.body.classList.add("panel-open");
  panel.querySelector("[data-close-panel], [data-close-msg-panel]")?.focus();
}

function closePanel(panel) {
  if (!panel || !panel.classList.contains("is-open")) return;
  panel.classList.remove("is-open");
  panel.setAttribute("aria-hidden", "true");
  if (panel === favoritesOverlay) {
    favoritesTrigger.setAttribute("aria-expanded", "false");
  } else if (panel.id === "msgOverlay") {
    document.getElementById("navMsgIcon")?.setAttribute("aria-expanded", "false");
  }
  if (!document.querySelector(".panel-overlay.is-open")) {
    document.body.classList.remove("panel-open");
  }
  const triggerToRestore = lastPanelTrigger;
  lastPanelTrigger = null;
  if (triggerToRestore && triggerToRestore.isConnected) triggerToRestore.focus();
}

favoritesTrigger.addEventListener("click", () => {
  if (favoritesOverlay.classList.contains("is-open")) {
    closePanel(favoritesOverlay);
    return;
  }
  renderFavorites();
  openPanel(favoritesOverlay, favoritesTrigger);
});
if (!window.__storefrontCoreHeaderBound) {
  profileTrigger.addEventListener("click", () => {
    document.dispatchEvent(new CustomEvent("storefront:show-profile"));
  });
}
[favoritesOverlay].filter(Boolean).forEach(panel => {
  panel.addEventListener("click", event => {
    if (
      event.target === panel
      || event.target.closest("[data-close-panel]")
      || event.target.closest('a[href^="#"]')
    ) closePanel(panel);
  });
});
favoritesList.addEventListener("click", event => {
  const removeButton = event.target.closest("[data-remove-favorite]");
  if (!removeButton) return;
  const previousFavorites = [...favorites];
  favorites = favorites.filter(id => id !== removeButton.dataset.removeFavorite);
  saveFavorites(previousFavorites).then(() => {
    renderFavorites();
    renderSearchResults();
  });
  renderFavorites();
  renderSearchResults();
});
searchResults.addEventListener("click", event => {
  const favoriteButton = event.target.closest("[data-toggle-favorite]");
  if (favoriteButton) {
    toggleFavorite(favoriteButton.dataset.toggleFavorite);
  } else if (event.target.closest("a")) {
    closeHeaderSearch();
  }
});
window.addEventListener("storage", event => {
  if (event.key !== favoritesStorageKey) return;
  favorites = readStoredFavorites();
  renderFavorites();
  renderSearchResults();
  notifyFavoritesChanged();
});
document.addEventListener("header:mock-favorites-updated", event => {
  const updatedFavorites = event.detail?.favorites;
  if (!Array.isArray(updatedFavorites)) {
    throw new TypeError("Favorite update event must include a favorites array.");
  }
  favoritesStorageError = "";
  const productIds = new Set(storefront.products.map(product => product.id));
  favorites = [...new Set(updatedFavorites.filter(id => (
    typeof id === "string" && productIds.has(id)
  )))];
  renderFavorites();
  renderSearchResults();
  notifyFavoritesChanged();
});
document.addEventListener("keydown", event => {
  if (event.key === "Tab" && favoritesOverlay.classList.contains("is-open")) {
    const focusables = [...favoritesOverlay.querySelectorAll('a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])')]
      .filter(el => el.offsetParent !== null);
    if (focusables.length) {
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
    return;
  }
  if (event.key !== "Escape") return;
  if (navMenu.classList.contains("is-open")) setNavigationOpen(false);
  document.querySelectorAll(".panel-overlay.is-open").forEach(closePanel);
});

renderFavorites();
