/**
 * 职鲸 License 激活模块 v3
 * 一人一码（绑定邮箱）· 双档位 · 永久买断 · 换电脑可重激活
 */
const LICENSE = {
  _SECRET: 'zhiwhale_2026_sleepwell',
  _PRO_SECRET: 'zhiwhale_pro_2026_v2',
  _STORAGE_KEY: 'zhiwhale_license',

  _TIERS: {
    free:    { name: '免费版', emoji: '🆓', price: '0', features: [] },
    premium: { name: '高级版', emoji: '💎', price: '8.8', features: ['unlimited_history', 'resume_templates_3'] },
    pro:     { name: '专业版', emoji: '👑', price: '18.8', features: ['unlimited_history', 'resume_templates_5', 'advanced_background', 'batch_greetings', 'priority_features', 'author_support'] },
  },

  /** 验证激活码（需邮箱+码） */
  validateKey(key, email) {
    if (!key || !email) return { valid: false, reason: '请输入激活码和邮箱' };
    const cleanKey = key.replace(/\s/g, '').toUpperCase();
    const cleanEmail = email.trim().toLowerCase();

    // 格式：ZW-PRE-XXXX-XXXX-XXXX 或 ZW-PRO-XXXX-XXXX-XXXX
    const match = cleanKey.match(/^ZW-(PRE|PRO)-([A-Z0-9]{4})-([A-Z0-9]{4})-([A-Z0-9]{4})$/);
    if (!match) return { valid: false, reason: '激活码格式不正确（格式：ZW-PRE-XXXX-XXXX-XXXX）' };

    const tierPrefix = match[1];
    const tier = tierPrefix === 'PRO' ? 'pro' : 'premium';
    const secret = tier === 'pro' ? this._PRO_SECRET : this._SECRET;

    // 用邮箱重新计算，对比激活码是否匹配
    const expected = this.generateKey(cleanEmail, tier);
    if (cleanKey === expected) {
      return { valid: true, email: cleanEmail, tier, ...this._TIERS[tier], activatedAt: new Date().toISOString() };
    }
    return { valid: false, reason: '激活码与邮箱不匹配。请确认邮箱和激活码是否正确。' };
  },

  async save(licenseData) {
    const data = { ...licenseData, activatedAt: new Date().toISOString(), version: '5.0' };
    await chrome.storage.local.set({ [this._STORAGE_KEY]: data });
    return data;
  },

  async load() {
    const result = await chrome.storage.local.get(this._STORAGE_KEY);
    return result[this._STORAGE_KEY] || null;
  },

  async getTier() {
    const data = await this.load();
    return data?.tier || 'free';
  },

  async getLicenseInfo() {
    const data = await this.load();
    if (!data?.valid) return { tier: 'free', ...this._TIERS.free, email: '' };
    return data;
  },

  async isActivated() {
    return (await this.getTier()) !== 'free';
  },

  async hasFeature(featureName) {
    const data = await this.load();
    if (!data?.valid) return false;
    return (data.features || []).includes(featureName);
  },

  getTierInfo(tierName) {
    return this._TIERS[tierName] || this._TIERS.free;
  },

  /** 生成激活码（仅作者使用，一人一码，绑定邮箱） */
  generateKey(email, tier) {
    const secret = tier === 'pro' ? this._PRO_SECRET : this._SECRET;
    const prefix = tier === 'pro' ? 'PRO' : 'PRE';
    const hash = this._hash(email.trim().toLowerCase(), secret);
    return `ZW-${prefix}-${hash.slice(0, 4)}-${hash.slice(4, 8)}-${hash.slice(8, 12)}`;
  },

  _hash(input, salt) {
    let h = 0;
    const s = input + salt;
    for (let i = 0; i < s.length; i++) { h = ((h << 5) - h) + s.charCodeAt(i); h |= 0; }
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    let r = ''; let v = Math.abs(h);
    for (let i = 0; i < 16; i++) { r += chars[v % chars.length]; v = Math.floor(v / chars.length); if (v === 0) v = Math.abs(h) + i * 7; }
    return r;
  },
};
