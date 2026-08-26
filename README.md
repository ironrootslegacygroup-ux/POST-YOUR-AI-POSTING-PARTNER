# POST — Your AI Posting Partner 🚀
> **The Autonomous AI Video Producer & Multi-Platform Distribution Engine**  

---

## 🎯 Executive Summary & SaaS Architecture
**Post** is an autonomous AI video producer and distribution platform designed to passively capture, edit, and publish short-form viral content at scale. 

### Subscription & Value Tiers
* **Creator & Business Tier ($59/month):** Tailored for creators, personal brands, and local business owners. Focuses on passive camera feed capture, automated viral clipping, and push-to-post publishing for maximum organic reach and foot traffic.
* **E-Commerce & Entrepreneur Tier ($159/month):** Built for online store owners. Includes all Creator features plus automated product asset extraction from Shopify and Zendrop, shoppable video generation, and direct response ad creation.

---

## ⚙️ Core Architectural Modules

1. **Universal Connectivity Hub**
   * Seamlessly connects via Bluetooth, Wi-Fi, or network protocols to any camera feed, including mobile devices, GoPros, studio setups, and local IP/security cameras.
   * **Hardware Ingestion Hub:** Dedicated live stream handlers and webhooks (RTSP/Webhooks/APIs) supporting external ecosystems such as security cameras, Ring systems, and Meta Smart Glasses.

2. **Passive Viral Capture & Editing Engine**
   * Powered by AI trained on virality metrics to actively monitor live or recorded footage.
   * Automatically isolates, clips, and edits high-potential moments into vertical 9:16 videos equipped with dynamic captions and engaging pacing.
   * **AI Event-Filtering Pre-Processor:** Analyzes live feeds in real-time, filters out dead space, detects high-excitement triggers, auto-clips highlights, and routes them into the review queue.

3. **Human-in-the-Loop Notification & Approval Loop**
   * Real-time push notifications sent instantly when a clip is ready for deployment.
   * **Tri-Action Routing:** 
     * **Post:** Instantly publish to connected social channels.
     * **Edit:** Manually tweak pacing, captions, or framing.
     * **Reject & Regenerate:** Trigger a live consultation with the AI virality coach.

4. **Interactive AI Virality Guardrail**
   * When `Reject` is selected, an active voice or chat consultation opens with an AI viral coach.
   * Warns users if requested edits will harm view retention or conversion rates, and proposes data-backed viral compromises.

5. **Self-Evolving Virality Engine**
   * Autonomous competitive intelligence system that continuously monitors trending formats and competitor AI tools.
   * Automatically ingests new hook templates, audio-pairing strategies, and editing frameworks to maintain peak algorithmic performance.

6. **Automated Social Media Pipeline & Publishing**
   * Direct API integration with TikTok, Instagram Reels, and YouTube Shorts for scheduled automated publishing.

---

## 🔒 Enterprise-Grade Infrastructure & Safeguards

* **API Rate Limiting & Queue Management:** Robust exponential backoff and retry queues implemented via Supabase triggers and edge functions to handle high-volume publishing without crashing active sessions.
* **Storage Lifecycle Management:** Strict lifecycle rules enforced on Supabase storage buckets to automatically purge raw, uncompressed video source files immediately upon processing and publishing completion, preventing cloud storage bloat.
* **Server-Side Billing Synchronization:** Direct binding of user feature access server-side to active Stripe webhook events (`customer.subscription.updated` / `deleted`), eliminating client-side session reliance for premium tier verification.

---

## 🏆 Flagship Proofs of Concept (PoCs)

* **Lady Lola Food Truck:** Local culinary engine capturing live kitchen and service footage to generate viral food edits and event promos driving real-world foot traffic.
* **Your Best Choice Yet:** E-commerce engine utilizing product URLs and automated asset extraction to generate shoppable TikTok Shop videos and direct response ad creatives.

---

