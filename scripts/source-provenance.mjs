export const sourceKinds = [
  'Scenario reference',
  'Government source',
  'Independent research',
  'News reporting',
  'Research paper',
  'First-party',
  'Other source'
];

const sourceHosts = {
  'Scenario reference': new Set(['ai-2027.com', 'blog.aifutures.org', 'lesswrong.com']),
  'Government source': new Set(['aisi.gov.uk', 'bacs.admin.ch', 'bis.gov', 'cisa.gov', 'digital-strategy.ec.europa.eu', 'foreignaffairs.house.gov', 'gov.uk', 'ised-isde.canada.ca', 'ncsc.gov.uk', 'nist.gov']),
  'Independent research': new Set(['artificialanalysis.ai', 'arcprize.org', 'epoch.ai', 'evals.alignment.org', 'metr.org', 'mini-frontier-lab.ai', 'transluce.org', 'vals.ai']),
  'News reporting': new Set(['apnews.com', 'ft.com', 'news.bloomberglaw.com', 'politico.com', 'reuters.com', 'theverge.com']),
  'Research paper': new Set(['arxiv.org']),
  'First-party': new Set(['about.fb.com', 'alibabacloud.com', 'anthropic.com', 'api-docs.deepseek.com', 'assets.claude.com', 'blog.google', 'data.alibabagroup.com', 'deepmind.google', 'deploymentsafety.openai.com', 'docs.qwencloud.com', 'help.openai.com', 'huggingface.co', 'investor.nvidia.com', 'investors.danaher.com', 'kimi.com', 'longcat.ai', 'microsoft.com', 'mistral.ai', 'nebius.com', 'news.samsung.com', 'noeri.ai', 'nvidianews.nvidia.com', 'openai.com', 'research.meta.ai', 'research.nvidia.com', 'thinkingmachines.ai', 'z.ai'])
};

const sourceUrlKinds = new Map([
  [
    'https://storage.googleapis.com/deepmind-media/papers/hfe_tech_paper.pdf',
    'First-party'
  ]
]);

const movedSourceUrls = new Map([
  [
    'https://api-docs.deepseek.com/news/news251017',
    'https://api-docs.deepseek.com/news/news261017/'
  ]
]);

export function resolveSourceUrl(url) {
  return movedSourceUrls.get(url) || url;
}

export function describeSource(url) {
  try {
    const parsedUrl = new URL(url);
    const exactKind = sourceUrlKinds.get(parsedUrl.href);
    if (exactKind) return exactKind;
    const host = parsedUrl.hostname.replace(/^www\./, '');
    return Object.entries(sourceHosts).find(([, hosts]) => hosts.has(host))?.[0] || 'Other source';
  } catch {
    return 'Other source';
  }
}
