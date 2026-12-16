<template>
  <aside
    class="newsletter-banner"
    aria-label="Weekly Top Picks newsletter signup"
    data-testid="newsletter-signup-banner"
  >
    <div class="newsletter-banner__copy">
      <p class="newsletter-banner__eyebrow">WEEKLY TOP PICKS</p>
      <h3 class="newsletter-banner__title">
        Get the Weekly Top Picks in your inbox
      </h3>
      <p class="newsletter-banner__subtitle">
        Our weekly Top Picks newsletter highlights the best upcoming live music,
        featured shows, ticket giveaways, and local stories—hand-picked by the
        EZ Vibes team every week.
      </p>
    </div>

    <div
      v-if="submitted"
      class="newsletter-banner__success"
      role="status"
      data-testid="newsletter-signup-success"
    >
      You're on the list! Watch your inbox for this week's Top Picks.
    </div>

    <form
      v-else
      class="newsletter-banner__form"
      data-testid="newsletter-signup-form"
      @submit.prevent="handleSubmit"
    >
      <div class="newsletter-banner__row">
        <label class="sr-only" for="newsletter-signup-email">
          Email address
        </label>
        <input
          id="newsletter-signup-email"
          v-model="email"
          type="email"
          required
          placeholder="you@example.com"
          class="newsletter-banner__input"
          :disabled="submitting"
          data-testid="newsletter-email-input"
        />
        <input
          v-model="website"
          type="text"
          name="website"
          tabindex="-1"
          autocomplete="off"
          aria-hidden="true"
          class="sr-only"
        />
        <button
          type="submit"
          class="newsletter-banner__btn"
          :disabled="submitting || !email.trim()"
          data-testid="newsletter-submit-btn"
        >
          {{ submitting ? 'Subscribing…' : 'Join the newsletter' }}
        </button>
      </div>
      <p
        v-if="errorMessage"
        class="newsletter-banner__error"
        role="alert"
        data-testid="newsletter-signup-error"
      >
        {{ errorMessage }}
      </p>
    </form>
  </aside>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { subscribeToNewsletter } from '../../composables/useApi';
import {
  resolveNewsletterAttribution,
  trackDiscoveryEvent,
} from '../../utils/analytics';

const props = withDefaults(
  defineProps<{
    utmSource?: string;
    utmCampaign?: string;
  }>(),
  {
    utmSource: 'nido_web',
    utmCampaign: 'weekly_top_picks',
  },
);

const email = ref('');
const website = ref('');
const submitting = ref(false);
const submitted = ref(false);
const errorMessage = ref('');

const handleSubmit = async () => {
  const trimmed = email.value.trim();
  if (!trimmed || submitting.value) return;

  submitting.value = true;
  errorMessage.value = '';
  const attribution = resolveNewsletterAttribution({
    utmSource: props.utmSource,
    utmCampaign: props.utmCampaign,
  });
  void trackDiscoveryEvent('newsletter_subscribe_attempt', {
    source_surface: attribution.utmSource,
    campaign: attribution.utmCampaign,
  });
  try {
    if (typeof subscribeToNewsletter === 'function') {
      await subscribeToNewsletter({
        email: trimmed,
        utmSource: attribution.utmSource,
        utmMedium: attribution.utmMedium,
        utmCampaign: attribution.utmCampaign,
        ...(website.value.trim() ? { website: website.value.trim() } : {}),
      });
    }
    submitted.value = true;
    email.value = '';
    void trackDiscoveryEvent('newsletter_subscribe_success', {
      source_surface: attribution.utmSource,
      campaign: attribution.utmCampaign,
    });
  } catch {
    errorMessage.value =
      'Unable to subscribe right now. Please check your email and try again.';
    void trackDiscoveryEvent('newsletter_subscribe_error', {
      source_surface: attribution.utmSource,
      campaign: attribution.utmCampaign,
    });
  } finally {
    submitting.value = false;
  }
};
</script>

<style scoped>
.newsletter-banner {
  display: grid;
  grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr);
  align-items: center;
  gap: 24px;
  padding: 28px 32px;
  border-radius: var(--ez-radius-card, 16px);
  background: var(--ez-ink, #0a0a0a);
  color: var(--ez-text-on-dark, #ffffff);
}

.newsletter-banner__copy {
  min-width: 0;
}

.newsletter-banner__eyebrow {
  margin: 0 0 6px;
  font-size: 12px;
  font-weight: 800;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: var(--ez-mint, #6dd5a5);
}

.newsletter-banner__title {
  margin: 0 0 6px;
  font-size: 22px;
  font-weight: 800;
  line-height: 1.2;
  letter-spacing: -0.02em;
  color: var(--ez-text-on-dark, #ffffff);
}

.newsletter-banner__subtitle {
  margin: 0;
  font-size: 15px;
  color: var(--ez-text-muted-on-dark, #c4c4c8);
  line-height: 1.5;
}

.newsletter-banner__form {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 8px;
  min-width: 0;
}

.newsletter-banner__row {
  display: flex;
  flex-wrap: nowrap;
  align-items: stretch;
  gap: 10px;
}

.newsletter-banner__input {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 44px;
  padding: 10px 14px;
  border-radius: var(--ez-radius-control, 12px);
  border: 1px solid var(--ez-field-border, #9ca3af);
  background: var(--ez-surface, #ffffff);
  font-family: inherit;
  font-size: 15px;
  color: var(--ez-ink, #0a0a0a);
  box-sizing: border-box;
}

.newsletter-banner__input::placeholder {
  color: var(--ez-text-muted, #4b5563);
}

.newsletter-banner__input:focus-visible {
  outline: none;
  box-shadow: var(--ez-focus, 0 0 0 3px #6dd5a5);
}

.newsletter-banner__btn {
  flex-shrink: 0;
  min-height: 44px;
  padding: 10px 20px;
  border-radius: var(--ez-radius-control, 12px);
  border: 1px solid var(--ez-mint, #6dd5a5);
  background: var(--ez-mint, #6dd5a5);
  color: var(--ez-ink, #0a0a0a);
  font-weight: 700;
  font-size: 14px;
  cursor: pointer;
  white-space: nowrap;
}

.newsletter-banner__btn:hover:not(:disabled) {
  background: #59c894;
  border-color: #59c894;
}

.newsletter-banner__btn:disabled {
  opacity: 1;
  background: #374151;
  border-color: #4b5563;
  color: #f3f4f6;
  cursor: not-allowed;
}

.newsletter-banner__success {
  padding: 14px 16px;
  border-radius: var(--ez-radius-control, 12px);
  background: var(--ez-mint-soft, #d9f7e8);
  color: var(--ez-green-strong, #0b5a3c);
  font-weight: 700;
  font-size: 14px;
}

.newsletter-banner__error {
  margin: 2px 0 0;
  color: #fecaca;
  font-size: 13px;
  font-weight: 600;
}

@media (max-width: 860px) {
  .newsletter-banner {
    grid-template-columns: 1fr;
    padding: 24px 20px;
  }
}

@media (max-width: 540px) {
  .newsletter-banner__row {
    flex-direction: column;
  }

  .newsletter-banner__btn {
    width: 100%;
    text-align: center;
  }
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}
</style>
