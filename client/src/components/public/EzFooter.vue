<template>
  <footer class="ez-footer">
    <div class="ez-footer__inner">
      <div class="ez-footer__brand">
        <div class="ez-footer__logo">
          <span class="ez-footer__badge" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none">
              <path
                d="M4 7.5h7v2.6H6.8v1.8h3.7v2.4H6.8v1.9H11v2.6H4V7.5Zm9.5 0H20v2.4l-3.7 6.3H20v2.6h-6.8v-2.4l3.7-6.3h-3.4V7.5Z"
                fill="#6dd5a5"
              />
            </svg>
          </span>
          <span class="ez-footer__name">EZ Vibes</span>
        </div>
        <p class="ez-footer__credit">Calendar powered by Nido</p>
      </div>

      <nav class="ez-footer__links" aria-label="Footer">
        <a
          href="https://www.ezvibes.us/top-picks"
          target="_blank"
          rel="noopener noreferrer"
          class="ez-footer__link"
        >
          Top Picks
        </a>
        <a
          href="https://www.ezvibes.us/about"
          target="_blank"
          rel="noopener noreferrer"
          class="ez-footer__link"
        >
          About
        </a>
        <a
          href="https://www.ezvibes.us/partnerships"
          target="_blank"
          rel="noopener noreferrer"
          class="ez-footer__link"
        >
          Partnerships
        </a>
        <a
          href="https://discord.gg/QyGMywap"
          target="_blank"
          rel="noopener noreferrer"
          class="ez-footer__link"
        >
          Join the Discord
        </a>
      </nav>
    </div>
  </footer>
</template>

<style scoped>
.ez-footer {
  background: var(--ez-ink, #0a0a0a);
  color: var(--ez-text-on-dark, #ffffff);
  padding: 40px;
}

.ez-footer__inner {
  max-width: 1160px;
  margin: 0 auto;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 24px;
}

.ez-footer__logo {
  display: inline-flex;
  align-items: center;
  gap: 12px;
}

.ez-footer__badge {
  width: 44px;
  height: 44px;
  border-radius: 10px;
  background: #171717;
  border: 1px solid #262626;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.ez-footer__name {
  font-size: 20px;
  font-weight: 700;
  letter-spacing: -0.02em;
  color: var(--ez-text-on-dark, #ffffff);
}

.ez-footer__credit {
  margin: 10px 0 0;
  font-size: 14px;
  color: var(--ez-text-muted-on-dark, #c4c4c8);
}

.ez-footer__links {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 24px;
}

.ez-footer__link {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  font-size: 14px;
  font-weight: 600;
  color: var(--ez-text-on-dark, #ffffff);
  text-decoration: none;
}

.ez-footer__link:hover {
  color: var(--ez-mint, #6dd5a5);
}

@media (max-width: 640px) {
  .ez-footer {
    padding: 32px 16px;
  }

  .ez-footer__links {
    gap: 16px;
  }
}
</style>
