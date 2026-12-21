const { createClient } = require('@supabase/supabase-js');
const { OpenAI } = require('openai');
const axios = require('axios');
const { put } = require('@vercel/blob');
const he = require('he');
const { logTextGenerationUsage, logImageGenerationUsage } = require('./aiUsageLogger');

// --- Initialize Clients ---
// Lazy initialization for Supabase - only create client when needed and if credentials are available
let supabase = null;

function getSupabaseClient() {
  // Check if credentials are available
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_KEY) {
    return null;
  }

  // Initialize client only if not already created
  if (!supabase) {
    try {
      supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);
    } catch (error) {
      console.warn('[CoreLogic] Failed to initialize Supabase client:', error.message);
      return null;
    }
  }
  
  return supabase;
}

// OpenAI client - initialize lazily as well
let openai = null;

function getOpenAIClient() {
  if (!process.env.OPENAI_API_KEY) {
    return null;
  }

  if (!openai) {
    try {
      openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
    } catch (error) {
      console.warn('[CoreLogic] Failed to initialize OpenAI client:', error.message);
      return null;
    }
  }
  
  return openai;
}

// --- Constants ---
// gpt-image-1 was shut down by OpenAI on 23 Oct 2026; gpt-image-2.5-flare replaces it.
const IMAGE_GEN_MODEL = process.env.IMAGE_GEN_MODEL || 'gpt-image-2.5-flare';
// gpt-3.5-turbo was shut down by OpenAI on 23 Oct 2026; gpt-4o-mini is the same chat-completions API.
const SUMMARY_MODEL = process.env.SUMMARY_MODEL || 'gpt-4o-mini';
const IMAGE_GEN_QUALITY = 'medium';

const SEARCH_QUERIES = [
    "latest research microplastics human health site:nature.com OR site:sciencedirect.com", "global microplastic pollution report 2025 site:who.int OR site:unep.org",
    "microplastics ubiquity environment food chain site:nature.com", "emerging health concerns microplastics 2025 site:thelancet.com OR site:nih.gov",
    "policy innovation to prevent microplastic contamination 2025", "how microplastics enter the human body ingestion inhalation dermal site:ncbi.nlm.nih.gov",
    "bioaccumulation of microplastics in human organs site:sciencedirect.com", "crossing blood brain barrier microplastics placenta gut brain site:nature.com",
    "translocation of microplastics to brain or placenta site:cell.com", "microplastics inflammation oxidative stress endocrine disruption site:ncbi.nlm.nih.gov",
    "microplastics gut microbiome dysbiosis immunity site:gut.bmj.com OR site:nature.com", "microplastics reproductive health fetal exposure site:thelancet.com",
    "microplastics impact on brain neurological disorders site:sciencedirect.com", "microplastics and chronic disease cancer diabetes cardiovascular site:who.int",
    "microplastics linked to erectile dysfunction antibiotic resistance superbugs", "food contamination microplastics seafood produce packaging site:efsa.europa.eu",
    "airborne microplastics indoor exposure site:epa.gov OR site:pubmed.ncbi.nlm.nih.gov", "textiles cosmetics furniture microplastic emissions site:echa.europa.eu",
    "wellness industry microplastics awareness detox contradictions site:gwi.org", "clean living vs microplastic reality wellness narrative site:mindbodygreen.com OR site:wellandgood.com",
    "microplastics detox evidence probiotics antioxidants site:ncbi.nlm.nih.gov", "individual microplastic exposure reduction tips 2025 site:cdc.gov OR site:who.int",
    "new technologies microplastic removal blood purification 2025", "probiotic and antioxidant strategies microplastic detox site:sciencedirect.com",
    "wellness program standards to reduce microplastic exposure site:spaindustry.org", "2025 microplastic research priorities wellness industry site:gwi.org OR site:nih.gov",
    "call to action microplastics wellness sustainability site:globalwellnesssummit.com", "research gaps in microplastic and human health site:thelancet.com OR site:who.int"
];

// --- Helper Functions ---

/**
 * Enhanced Google Share URL resolver that handles various redirect scenarios
 * @param {string} url - The URL to resolve
 * @returns {Promise<string>} - The resolved URL
 */
async function resolveGoogleShareUrl(url) {
  if (!url.includes('share.google') && !url.includes('goo.gl') && !url.includes('bit.ly') && !url.includes('t.co')) {
    return url; // Not a shortened URL, return as-is
  }

  console.log(`[URL Resolver] Resolving shortened/share URL: ${url}`);
  
  try {
    // For Google Share URLs, use GET request to follow all redirects
    if (url.includes('share.google')) {
      console.log(`[URL Resolver] Google Share URL detected, using GET to follow all redirects`);
      const getResponse = await axios.get(url, { 
        timeout: 15000, 
        maxRedirects: 10,
        validateStatus: null, // Accept any status code including 403
        headers: {
          'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7',
          'Accept-Language': 'en-US,en;q=0.9',
          'Accept-Encoding': 'gzip, deflate, br',
          'Connection': 'keep-alive',
          'Upgrade-Insecure-Requests': '1',
          'Sec-Fetch-Dest': 'document',
          'Sec-Fetch-Mode': 'navigate',
          'Sec-Fetch-Site': 'none',
          'Sec-Fetch-User': '?1',
          'Cache-Control': 'max-age=0',
          'DNT': '1',
          'Sec-Ch-Ua': '"Not_A Brand";v="8", "Chromium";v="120", "Google Chrome";v="120"',
          'Sec-Ch-Ua-Mobile': '?0',
          'Sec-Ch-Ua-Platform': '"macOS"'
        }
      });
      
      // Get the final redirected URL - try multiple methods
      const resolvedUrl = getResponse.request.res.responseUrl || 
                         getResponse.request._redirectable?._currentUrl || 
                         getResponse.request.res.responseUrl ||
                         url;
      
      if (resolvedUrl !== url) {
        console.log(`[URL Resolver] Resolved via GET: ${url} -> ${resolvedUrl}`);
        return resolvedUrl;
      }
    } else {
      // For other shortened URLs, try HEAD request first (no content download)
      const headResponse = await axios.head(url, { 
        timeout: 15000, 
        maxRedirects: 10,
        validateStatus: null // Accept any status code including 403
      });
      
      // Get the final redirected URL - try multiple methods
      const resolvedUrl = headResponse.request.res.responseUrl || 
                         headResponse.request._redirectable?._currentUrl || 
                         headResponse.request.res.responseUrl ||
                         url;
      
      if (resolvedUrl !== url) {
        console.log(`[URL Resolver] Resolved via HEAD: ${url} -> ${resolvedUrl}`);
        return resolvedUrl;
      }
    }
  } catch (headError) {
    console.log(`[URL Resolver] HEAD failed, trying GET...`);
  }

  try {
    // If HEAD fails, try GET request
    const getResponse = await axios.get(url, { 
      timeout: 15000, 
      maxRedirects: 10,
      validateStatus: null // Accept any status code including 403
    });
    
    // Get the final redirected URL - try multiple methods
    const resolvedUrl = getResponse.request.res.responseUrl || 
                       getResponse.request._redirectable?._currentUrl || 
                       getResponse.request.res.responseUrl ||
                       url;
    
    if (resolvedUrl !== url) {
      console.log(`[URL Resolver] Resolved via GET: ${url} -> ${resolvedUrl}`);
      
      // Additional check: if we got a 403 but the URL changed, that's still success
      if (getResponse.status === 403) {
        console.log(`[URL Resolver] Got 403 but URL redirected successfully: ${resolvedUrl}`);
      }
      
      return resolvedUrl;
    }
  } catch (getError) {
    console.warn(`[URL Resolver] Both HEAD and GET failed for ${url}. Using original URL. Error: ${getError.message}`);
  }

  return url; // Return original URL if resolution fails
}

async function fetchArticlesFromGoogle(query, numResults = 10) {
    const apiKey = process.env.GOOGLE_API_KEY;
    const cxId = process.env.GOOGLE_SEARCH_ENGINE_ID;
    const apiUrl = "https://www.googleapis.com/customsearch/v1";
    if (!apiKey || !cxId) {
        return { success: false, error: { message: "Google API Key or CX ID is missing." } };
    }
    const params = { key: apiKey, cx: cxId, q: query, num: numResults };
    try {
        const response = await axios.get(apiUrl, { params, timeout: 20000 });
        if (response.data && response.data.items) {
            const articles = response.data.items.map(item => {
                // Decode HTML entities in title and snippet
                const decodedTitle = item.title
                    .replace(/&#x27;/g, "'")
                    .replace(/&#39;/g, "'")
                    .replace(/&quot;/g, '"')
                    .replace(/&ldquo;/g, '"')
                    .replace(/&rdquo;/g, '"')
                    .replace(/&lsquo;/g, "'")
                    .replace(/&rsquo;/g, "'")
                    .replace(/&amp;/g, '&')
                    .replace(/&lt;/g, '<')
                    .replace(/&gt;/g, '>')
                    .replace(/&nbsp;/g, ' ')
                    // Remove HTML tags and convert to plain text
                    .replace(/<em>/g, '').replace(/<\/em>/g, '')
                    .replace(/<strong>/g, '').replace(/<\/strong>/g, '')
                    .replace(/<b>/g, '').replace(/<\/b>/g, '')
                    .replace(/<i>/g, '').replace(/<\/i>/g, '')
                    .replace(/<u>/g, '').replace(/<\/u>/g, '');
                
                const decodedSnippet = item.snippet
                    .replace(/&#x27;/g, "'")
                    .replace(/&#39;/g, "'")
                    .replace(/&quot;/g, '"')
                    .replace(/&ldquo;/g, '"')
                    .replace(/&rdquo;/g, '"')
                    .replace(/&lsquo;/g, "'")
                    .replace(/&rsquo;/g, "'")
                    .replace(/&amp;/g, '&')
                    .replace(/&lt;/g, '<')
                    .replace(/&gt;/g, '>')
                    .replace(/&nbsp;/g, ' ')
                    // Remove HTML tags and convert to plain text
                    .replace(/<em>/g, '').replace(/<\/em>/g, '')
                    .replace(/<strong>/g, '').replace(/<\/strong>/g, '')
                    .replace(/<b>/g, '').replace(/<\/b>/g, '')
                    .replace(/<i>/g, '').replace(/<\/i>/g, '')
                    .replace(/<u>/g, '').replace(/<\/u>/g, '');
                
                return { title: decodedTitle, link: item.link, snippet: decodedSnippet };
            });
            return { success: true, articles: articles };
        } else {
            return { success: true, articles: [] };
        }
    } catch (error) {
        const status = error.response?.status;
        const errorMessage = error.response?.data?.error?.message || error.message;
        if (error.code === 'ECONNABORTED') {
            return { success: false, error: { status: 'TIMEOUT', message: 'Google API call timed out.' } };
        }
        return { success: false, error: { status: status, message: errorMessage } };
    }
}

async function summarizeText(title, snippet) {
    if (!title) {
        console.warn('[summarizeText] Missing required fields:', { hasTitle: !!title, hasSnippet: !!snippet });
        return null;
    }
    // The latest_news table does not store the original snippet, so batch summary
    // back-fills only have the title. Fall back to the title, as the email processor does.
    if (!snippet || !String(snippet).trim()) {
        snippet = title;
    }
    
    const openaiClient = getOpenAIClient();
    if (!openaiClient) {
        console.warn('[summarizeText] OpenAI API key not configured');
        return null;
    }
    
    const prompt = `Generate a detailed summary of the article titled "${title}" with the provided snippet: "${snippet}". 

IMPORTANT FORMATTING REQUIREMENTS:
- Write exactly 6-8 complete, well-structured sentences
- Use proper punctuation: periods, commas, semicolons, and colons as appropriate
- Ensure each sentence ends with a period
- Use proper capitalization and grammar
- Write in a professional, journalistic style

CONTENT REQUIREMENTS:
- Capture the main topics and key findings comprehensively
- Include specific examples, important terms, and likely key search terms
- Mention product types (e.g., water bottles, food packaging) if relevant
- Include relevant category mentions (e.g., health impacts, environmental sources)
- Provide enough detail to significantly improve searchability for specific keywords and concepts

Respond with only the summary text, properly punctuated and formatted.`;
    
    const startTime = Date.now();
    try {
        const completion = await openaiClient.chat.completions.create({
            model: SUMMARY_MODEL, 
            messages: [{ role: "user", content: prompt }], 
            max_tokens: 250,
            temperature: 0.5, 
            n: 1,
        });
        
        const duration = Date.now() - startTime;
        let result = completion.choices[0]?.message?.content?.trim() || null;
        
        // Post-process to ensure proper punctuation and decode HTML entities
        if (result) {
            // Decode HTML entities (like &#x27; for apostrophe)
            result = result
                .replace(/&#x27;/g, "'")
                .replace(/&#39;/g, "'")
                .replace(/&quot;/g, '"')
                .replace(/&ldquo;/g, '"')
                .replace(/&rdquo;/g, '"')
                .replace(/&lsquo;/g, "'")
                .replace(/&rsquo;/g, "'")
                .replace(/&amp;/g, '&')
                .replace(/&lt;/g, '<')
                .replace(/&gt;/g, '>')
                .replace(/&nbsp;/g, ' ')
                // Remove HTML tags and convert to plain text
                .replace(/<em>/g, '').replace(/<\/em>/g, '')
                .replace(/<strong>/g, '').replace(/<\/strong>/g, '')
                .replace(/<b>/g, '').replace(/<\/b>/g, '')
                .replace(/<i>/g, '').replace(/<\/i>/g, '')
                .replace(/<u>/g, '').replace(/<\/u>/g, '');
            
            // Ensure the summary ends with a period
            if (!result.endsWith('.') && !result.endsWith('!') && !result.endsWith('?')) {
                result += '.';
            }
            
            // Clean up any double periods
            result = result.replace(/\.\.+/g, '.');
            
            // Ensure proper spacing after periods
            result = result.replace(/\.([A-Z])/g, '. $1');
        }
        
        // Log usage
        await logTextGenerationUsage(
            'openai',
            SUMMARY_MODEL,
            'summary',
            completion.usage,
            duration,
            true,
            null,
            process.env.OPENAI_API_KEY?.slice(-8) // Last 8 chars of API key for identification
        );
        
        return result;
    } catch (error) {
        const duration = Date.now() - startTime;
        console.error('Error generating summary with OpenAI:', error.response ? `${error.message} - ${JSON.stringify(error.response.data)}` : error.message);
        
        // Log failed usage
        await logTextGenerationUsage(
            'openai',
            SUMMARY_MODEL,
            'summary',
            { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
            duration,
            false,
            error,
            process.env.OPENAI_API_KEY?.slice(-8)
        );
        
        return null;
    }
}

// Keep the article's subject. Only soften words that tend to make the image model refuse the request.
function articleSubjectForImage(title) {
    if (!title) return 'environmental research';

    let subject = title.replace(/\s+/g, ' ').trim();
    subject = subject.replace(/\s+[-|–—]\s+(PMC|NIH|PubMed|ScienceDirect|Nature|The Lancet|WHO|CDC).*$/i, '');
    subject = subject.replace(/\.{2,}|…/g, '');
    subject = subject
        .replace(/\b(suicide|murder|killed|killing)\b/gi, 'harm')
        .replace(/\b(death|die|dying)\b/gi, 'loss');
    subject = subject.replace(/[^\p{L}\p{N}\s,.'’:-]/gu, ' ').replace(/\s+/g, ' ').trim();

    if (subject.length < 8) {
        subject = title.replace(/\s+/g, ' ').trim();
    }

    return subject.slice(0, 180);
}

function briefForImage(summary) {
    if (!summary || typeof summary !== 'string') return '';

    const cleaned = summary
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/\b(suicide|murder|killed|killing)\b/gi, 'harm')
        .replace(/\b(death|die|dying)\b/gi, 'loss');

    if (cleaned.length < 20) return '';
    return cleaned.slice(0, 900);
}

function escapeRegExp(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeMatchText(value) {
    return String(value || '')
        .toLowerCase()
        .replace(/[\u2010-\u2015]/g, '-')
        .replace(/\s+/g, ' ')
        .trim();
}

function keywordMatches(text, keyword) {
    if (!text || !keyword) return false;
    const term = typeof keyword === 'string' ? keyword : keyword.term;
    if (!term) return false;
    const prefix = typeof keyword === 'object' && keyword.prefix === true;
    const escaped = escapeRegExp(term).replace(/\s+/g, '\\s+');
    const pattern = prefix ? `\\b${escaped}\\w*` : `\\b${escaped}(?:s|es)?\\b`;
    return new RegExp(pattern, 'i').test(text);
}

function countKeywordHits(text, keywords) {
    if (!text) return 0;
    return keywords.reduce((count, keyword) => count + (keywordMatches(text, keyword) ? 1 : 0), 0);
}

const IMAGE_SCENES = [
    {
        id: 'wastewater',
        words: ['wastewater', 'sewage', 'filtration', { term: 'filtr', prefix: true }, 'treatment plant'],
        scene: 'a water treatment plant, pipes, tanks, or filtered water, not a generic laboratory'
    },
    {
        id: 'marine',
        words: [
            { term: 'ocean', prefix: true },
            'marine',
            'sea',
            'seas',
            'seaside',
            'beach',
            { term: 'coast', prefix: true },
            { term: 'fish', prefix: true },
            'seafood',
            'coral',
            'river',
            'rivers',
            'lake',
            'lakes',
            'aquatic',
            'mullet',
            'mugil',
            'fishery',
            'fisheries',
            'harbor',
            'harbour'
        ],
        scene: 'a coast, harbor, river, fishing boat, or open water, not a laboratory'
    },
    {
        id: 'farm',
        words: ['soil', { term: 'farm', prefix: true }, { term: 'agricultur', prefix: true }, 'crop', 'crops', 'greenhouse'],
        scene: 'a farm, field, soil, or greenhouse, not a laboratory'
    },
    {
        id: 'air',
        words: [
            'air',
            'airborne',
            'indoor',
            'outdoor',
            'dust',
            { term: 'textil', prefix: true },
            'clothing',
            'furniture',
            'home',
            { term: 'atmospher', prefix: true },
            { term: 'inhal', prefix: true },
            { term: 'wildfire', prefix: true },
            'smoke',
            'particulate'
        ],
        scene: 'outdoor air, a city street, a wildfire haze in daylight, or an ordinary indoor room, not a laboratory'
    },
    {
        id: 'reproductive',
        words: [
            { term: 'pregnan', prefix: true },
            'fetal',
            'placenta',
            { term: 'reproduct', prefix: true },
            'infant',
            'child',
            'children',
            'childhood',
            'birth',
            'fertility',
            'infertility',
            'fertile'
        ],
        scene: 'a calm clinic, nursery, or everyday family setting, with nothing graphic'
    },
    {
        id: 'brain',
        words: ['brain', { term: 'neuro', prefix: true }, 'behavior', 'behaviour', 'cognitive', 'memory'],
        scene: 'a calm everyday setting that suggests thinking, memory, or neurological health, with no graphic anatomy and no default laboratory'
    },
    {
        id: 'bone',
        words: ['bone', 'bones', { term: 'skelet', prefix: true }, 'osteoarthritis', 'cartilage', 'joint'],
        scene: 'a quiet clinic or an adult moving comfortably in everyday life, suggesting bone or joint health, with no graphic anatomy'
    },
    {
        id: 'endocrine',
        words: [{ term: 'endocrin', prefix: true }, { term: 'hormon', prefix: true }],
        scene: 'a quiet clinic or a person in everyday life, suggesting hormone or endocrine health, with no graphic anatomy and no default laboratory'
    },
    {
        id: 'cardio',
        words: ['heart', 'cardiac', { term: 'cardiovascular', prefix: true }, 'cardiotoxicity'],
        scene: 'a quiet clinic or a person walking outdoors, suggesting cardiovascular health, with no graphic anatomy'
    },
    {
        id: 'gut',
        words: ['gut', 'microbiome', 'gastrointestinal', 'intestine', 'intestinal', 'digestive'],
        scene: 'a kitchen, meal, or calm clinic suggesting digestive health, with no graphic anatomy'
    },
    {
        id: 'respiratory',
        words: ['lung', 'lungs', { term: 'respirat', prefix: true }],
        scene: 'an ordinary indoor room or outdoor air, suggesting breathing and respiratory health, with no graphic anatomy'
    },
    {
        id: 'health',
        words: ['blood', 'organ', 'organs', 'clinic', 'clinical'],
        scene: 'a quiet clinic or a person in everyday life, with no graphic anatomy and no default laboratory'
    },
    {
        id: 'food',
        words: [
            'food',
            'foods',
            'milk',
            { term: 'diet', prefix: true },
            { term: 'packag', prefix: true },
            'produce',
            'vegetable',
            'vegetables',
            'meat',
            'drink',
            'drinks',
            'honey',
            'kitchen',
            'meal',
            'toothpaste',
            'cosmetic',
            'cosmetics'
        ],
        scene: 'a kitchen, market, meal, or packaged food in everyday light, not a laboratory'
    },
    {
        id: 'policy',
        words: [
            'policy',
            'policies',
            { term: 'regulat', prefix: true },
            'law',
            'laws',
            { term: 'govern', prefix: true },
            'summit',
            'ban',
            'bans',
            'unep',
            'united nations',
            'annual report',
            'environment programme',
            'environment program',
            'echa'
        ],
        scene: 'a meeting, city street, or public building, not a laboratory'
    },
    {
        id: 'wildlife',
        words: ['wildlife', { term: 'bird', prefix: true }, 'penguin', 'animal', 'animals', { term: 'whale', prefix: true }, { term: 'turtle', prefix: true }],
        scene: 'the animal or its habitat, not a laboratory'
    }
];

const LAB_SCENE = 'a real laboratory bench. Lab coats belong only on people working there';
const DEFAULT_SCENE = 'the most literal place named by the article. Use a laboratory only when the article is about an experiment';
const LAB_SCENE_PATTERN = /\b(lab|laboratory|in vitro|assay|chromatograph|spectrom|microscop)\b/;

function matchSceneInText(text, { score = false } = {}) {
    const normalized = normalizeMatchText(text);
    if (!normalized) return null;

    if (!score) {
        for (const scene of IMAGE_SCENES) {
            if (scene.words.some((word) => keywordMatches(normalized, word))) {
                return scene;
            }
        }
        return null;
    }

    let best = null;
    let bestHits = 0;
    for (const scene of IMAGE_SCENES) {
        const hits = countKeywordHits(normalized, scene.words);
        if (hits > bestHits) {
            best = scene;
            bestHits = hits;
        }
    }
    return bestHits > 0 ? best : null;
}

function suggestSceneForImage(title, summary) {
    const titleMatch = matchSceneInText(title);
    if (titleMatch) return titleMatch.scene;

    const summaryMatch = matchSceneInText(summary, { score: true });
    if (summaryMatch) return summaryMatch.scene;

    const combined = `${normalizeMatchText(title)} ${normalizeMatchText(summary)}`.trim();
    if (LAB_SCENE_PATTERN.test(combined)) {
        return LAB_SCENE;
    }

    return DEFAULT_SCENE;
}

function hostnameFromUrl(articleUrl) {
    if (!articleUrl || typeof articleUrl !== 'string') return '';
    try {
        const withProtocol = /^https?:\/\//i.test(articleUrl) ? articleUrl : `https://${articleUrl}`;
        return new URL(withProtocol).hostname.toLowerCase();
    } catch {
        return '';
    }
}

function hostnameHasDomain(hostname, domain) {
    if (!hostname || !domain) return false;
    const suffix = String(domain).replace(/^\./, '').toLowerCase();
    return hostname === suffix || hostname.endsWith(`.${suffix}`);
}

const NATIONALITY_PATTERNS = [
    { keywords: ['japan', 'japanese', 'tokyo'], nationality: 'Japanese', domains: ['jp'] },
    { keywords: ['china', 'chinese', 'beijing', 'shanghai'], nationality: 'Chinese', domains: ['cn'] },
    { keywords: ['korea', 'korean', 'seoul'], nationality: 'Korean', domains: ['kr'] },
    { keywords: ['india', 'indian', 'mumbai', 'delhi'], nationality: 'Indian', domains: ['in'] },
    { keywords: ['singapore', 'singaporean'], nationality: 'Singaporean', domains: ['sg'] },
    { keywords: ['thailand', 'thai', 'bangkok'], nationality: 'Thai', domains: ['th'] },
    { keywords: ['vietnam', 'vietnamese', 'ho chi minh'], nationality: 'Vietnamese', domains: ['vn'] },
    { keywords: ['philippines', 'filipino', 'manila'], nationality: 'Filipino', domains: ['ph'] },
    { keywords: ['indonesia', 'indonesian', 'jakarta'], nationality: 'Indonesian', domains: ['id'] },
    { keywords: ['malaysia', 'malaysian', 'kuala lumpur'], nationality: 'Malaysian', domains: ['my'] },
    { keywords: ['germany', 'german', 'berlin', 'munich'], nationality: 'German', domains: ['de'] },
    { keywords: ['france', 'french', 'paris', 'lyon'], nationality: 'French', domains: ['fr'] },
    { keywords: ['uk', 'britain', 'british', 'london', 'england'], nationality: 'British', domains: ['uk', 'co.uk'] },
    { keywords: ['italy', 'italian', 'rome', 'milan'], nationality: 'Italian', domains: ['it'] },
    { keywords: ['spain', 'spanish', 'madrid', 'barcelona'], nationality: 'Spanish', domains: ['es'] },
    { keywords: ['netherlands', 'dutch', 'amsterdam'], nationality: 'Dutch', domains: ['nl'] },
    { keywords: ['sweden', 'swedish', 'stockholm'], nationality: 'Swedish', domains: ['se'] },
    { keywords: ['norway', 'norwegian', 'oslo'], nationality: 'Norwegian', domains: ['no'] },
    { keywords: ['denmark', 'danish', 'copenhagen'], nationality: 'Danish', domains: ['dk'] },
    { keywords: ['finland', 'finnish', 'helsinki'], nationality: 'Finnish', domains: ['fi'] },
    { keywords: ['poland', 'polish', 'warsaw'], nationality: 'Polish', domains: ['pl'] },
    { keywords: ['russia', 'russian', 'moscow'], nationality: 'Russian', domains: ['ru'] },
    { keywords: ['usa', 'united states', 'america', 'american', 'california', 'new york'], nationality: 'American', domains: ['us'] },
    { keywords: ['canada', 'canadian', 'toronto', 'vancouver'], nationality: 'Canadian', domains: ['ca'] },
    { keywords: ['mexico', 'mexican', 'mexico city'], nationality: 'Mexican', domains: ['mx'] },
    { keywords: ['brazil', 'brazilian', 'sao paulo', 'rio de janeiro'], nationality: 'Brazilian', domains: ['br'] },
    { keywords: ['argentina', 'argentinian', 'buenos aires'], nationality: 'Argentinian', domains: ['ar'] },
    { keywords: ['chile', 'chilean', 'santiago'], nationality: 'Chilean', domains: ['cl'] },
    { keywords: ['south africa', 'south african', 'cape town', 'johannesburg'], nationality: 'South African', domains: ['za'] },
    { keywords: ['nigeria', 'nigerian', 'lagos'], nationality: 'Nigerian', domains: ['ng'] },
    { keywords: ['egypt', 'egyptian', 'cairo'], nationality: 'Egyptian', domains: ['eg'] },
    { keywords: ['kenya', 'kenyan', 'nairobi'], nationality: 'Kenyan', domains: ['ke'] },
    { keywords: ['israel', 'israeli', 'tel aviv'], nationality: 'Israeli', domains: ['il'] },
    { keywords: ['saudi arabia', 'saudi', 'riyadh'], nationality: 'Saudi', domains: ['sa'] },
    { keywords: ['uae', 'united arab emirates', 'dubai'], nationality: 'Emirati', domains: ['ae'] },
    { keywords: ['turkey', 'turkish', 'istanbul'], nationality: 'Turkish', domains: ['tr'] },
    { keywords: ['australia', 'australian', 'sydney', 'melbourne'], nationality: 'Australian', domains: ['au'] },
    { keywords: ['new zealand', 'auckland'], nationality: 'New Zealander', domains: ['nz'] }
];

function nationalityInstruction(nationality) {
    return {
        context: nationality,
        instruction: `The article has a ${nationality} context. Include people only if they help explain it. If they appear, they can be ${nationality}, dressed for the actual scene rather than in lab coats.`
    };
}

function matchNationalityInText(text) {
    const normalized = normalizeMatchText(text);
    if (!normalized) return null;
    for (const pattern of NATIONALITY_PATTERNS) {
        if (pattern.keywords.some((keyword) => keywordMatches(normalized, keyword))) {
            return nationalityInstruction(pattern.nationality);
        }
    }
    return null;
}

function matchNationalityInUrl(articleUrl) {
    const hostname = hostnameFromUrl(articleUrl);
    if (!hostname) return null;
    for (const pattern of NATIONALITY_PATTERNS) {
        if (pattern.domains.some((domain) => hostnameHasDomain(hostname, domain))) {
            return nationalityInstruction(pattern.nationality);
        }
    }
    return null;
}

function matchRegionalContext(text) {
    const normalized = normalizeMatchText(text);
    if (!normalized) return null;

    if (keywordMatches(normalized, 'europe') || keywordMatches(normalized, 'european')) {
        return {
            context: 'European',
            instruction: 'The article has a European context. Include people only if they help explain it. If they appear, they can be European, dressed for the actual scene rather than in lab coats.'
        };
    }

    if (keywordMatches(normalized, 'asia') || keywordMatches(normalized, 'asian')) {
        return {
            context: 'Asian',
            instruction: 'The article has an Asian context. Include people only if they help explain it. If they appear, they can be Asian, dressed for the actual scene rather than in lab coats.'
        };
    }

    if (keywordMatches(normalized, 'africa') || keywordMatches(normalized, 'african')) {
        return {
            context: 'African',
            instruction: 'The article has an African context. Include people only if they help explain it. If they appear, they can be African, dressed for the actual scene rather than in lab coats.'
        };
    }

    return null;
}

function determineCulturalContext(title, articleUrl, summary) {
    return matchNationalityInText(title)
        || matchNationalityInUrl(articleUrl)
        || matchRegionalContext(title)
        || matchNationalityInText(summary)
        || matchRegionalContext(summary)
        || {
            context: 'Global',
            instruction: 'Include people only if they help explain the article. If they appear, show a natural mix of people dressed for the actual scene rather than in lab coats.'
        };
}

function buildImageGenerationPrompt(title, articleUrl, summary) {
    const subject = articleSubjectForImage(title);
    const summaryBrief = briefForImage(summary);
    const scene = suggestSceneForImage(title, summaryBrief);
    const culturalContext = determineCulturalContext(title, articleUrl, summaryBrief);
    const summaryBlock = summaryBrief
        ? `\nWHAT THE ARTICLE SAYS:\n${summaryBrief}\n\nUse those details to choose the specific subject of the photograph. Show the health topic, material, place, or everyday situation the article is actually about.\n`
        : '';

    return `Create a realistic editorial photograph that illustrates this article:

"${subject}"
${summaryBlock}
SCENE:
Show a specific place a reader would connect with that article. For this one, prefer ${scene}.
Depict the materials, landscape, workplace, or everyday situation the article is about. Do not turn unrelated articles into a generic science laboratory.

CRITICAL REQUIREMENTS:
- NO TEXT, WORDS, LETTERS, NUMBERS, OR WRITING OF ANY KIND
- NO SIGNS, LABELS, HEADLINES, CAPTIONS, OR SCREENS WITH READABLE CONTENT
- NO WATERMARKS, LOGOS, OR BRANDING

VISUAL STYLE:
- Realistic editorial photography
- Light that belongs in the place: daylight outdoors, ordinary indoor light at home, even light in a workplace
- Open composition, clean but believable
- Calm and constructive, quietly optimistic
- Not gloomy, dark, or disaster-like
- Not bright, celebratory, neon, or high-energy

PEOPLE:
- Many images should contain no people
- Add a person only when a human presence makes the article easier to understand
- Clothing matches the place. A lab coat is only for someone working at a laboratory bench. A kitchen, clinic, street, farm, office, or treatment plant should look like that place
- If people appear: calm and focused, a slight ease is fine, not grinning and not distressed
- ${culturalContext.instruction}
- No cultural stereotypes

No text anywhere in the image.`;
}

async function generateAndStoreImage(title, articleUrl, summary) {
    // Check for API key (not the client, which is lazily initialized later)
    if (!process.env.OPENAI_API_KEY || !process.env.BLOB_READ_WRITE_TOKEN || !title || !articleUrl) {
        console.error("generateAndStoreImage: Pre-requisites not met.", {
            hasOpenAIKey: !!process.env.OPENAI_API_KEY,
            hasBlobToken: !!process.env.BLOB_READ_WRITE_TOKEN,
            hasTitle: !!title,
            hasUrl: !!articleUrl
        });
        return null;
    }
    
    const new_prompt = buildImageGenerationPrompt(title, articleUrl, summary);
    
    const openaiClient = getOpenAIClient();
    if (!openaiClient) {
        throw new Error('OpenAI API key not configured');
    }
    
    const startTime = Date.now();
    try {
        const imageResponse = await openaiClient.images.generate({
            model: IMAGE_GEN_MODEL,
            prompt: new_prompt,
            n: 1,
            size: '1024x1024',
            quality: IMAGE_GEN_QUALITY,
            output_format: 'png',
        });

        const duration = Date.now() - startTime;
        const b64Json = imageResponse.data?.[0]?.b64_json;
        if (!b64Json) {
            const noDataError = new Error('No image data returned from OpenAI');
            await logImageGenerationUsage(
                'openai',
                IMAGE_GEN_MODEL,
                'image_generation',
                IMAGE_GEN_QUALITY,
                duration,
                false,
                noDataError,
                process.env.OPENAI_API_KEY?.slice(-8)
            );
            throw noDataError;
        }

        const imageBuffer = Buffer.from(b64Json, 'base64');
        if (!imageBuffer.length) {
            const bufferError = new Error('Failed to decode image data from OpenAI');
            await logImageGenerationUsage(
                'openai',
                IMAGE_GEN_MODEL,
                'image_generation',
                IMAGE_GEN_QUALITY,
                duration,
                false,
                bufferError,
                process.env.OPENAI_API_KEY?.slice(-8)
            );
            throw bufferError;
        }

        const sanitizedUrlPart = articleUrl.replace(/[^a-zA-Z0-9-_]/g, '_').substring(0, 100);
        const filename = `article-images/${sanitizedUrlPart}-${Date.now()}.png`;
        const blob = await put(filename, imageBuffer, { access: 'public', contentType: 'image/png', addRandomSuffix: false, token: process.env.BLOB_READ_WRITE_TOKEN });

        await logImageGenerationUsage(
            'openai',
            IMAGE_GEN_MODEL,
            'image_generation',
            IMAGE_GEN_QUALITY,
            duration,
            true,
            null,
            process.env.OPENAI_API_KEY?.slice(-8)
        );

        return blob.url;
    } catch (error) {
        const duration = Date.now() - startTime;
        const errorMessage = error?.error?.message || error?.message || 'Unknown image generation error';

        if (errorMessage.includes('safety system')) {
            console.warn(`Image generation blocked by safety system for title: "${title.substring(0, 50)}..."`);
            console.warn('This is likely due to sensitive content in the article title.');
            await logImageGenerationUsage(
                'openai',
                IMAGE_GEN_MODEL,
                'image_generation',
                IMAGE_GEN_QUALITY,
                duration,
                false,
                new Error('Safety system rejection'),
                process.env.OPENAI_API_KEY?.slice(-8)
            );
        } else {
            console.error('Error in generateAndStoreImage:', errorMessage);
            await logImageGenerationUsage(
                'openai',
                IMAGE_GEN_MODEL,
                'image_generation',
                IMAGE_GEN_QUALITY,
                duration,
                false,
                error,
                process.env.OPENAI_API_KEY?.slice(-8)
            );
        }

        throw new Error(errorMessage);
    }
}

async function generateTweetTextFromSummary(summary, maxLength) {
  if (!summary || !openai) {
      const truncated = summary.substring(0, maxLength - 3);
      const lastSpace = truncated.lastIndexOf(' ');
      return lastSpace > 0 ? truncated.substring(0, lastSpace) + '...' : truncated + '...';
  }

  const prompt = `You are a social media manager for an environmental news organization. Your task is to create a compelling tweet from the provided article summary.

Guidelines:
- The tone must be professional but urgent and engaging to encourage clicks.
- Extract the most eye-catching facts or statements from the summary.
- The final output MUST be a single block of text for the tweet body.
- CRITICALLY: Your entire response must NOT exceed ${maxLength} characters.
- Do NOT include any hashtags or URLs in your response.

Article Summary: "${summary}"`;

  const openaiClient = getOpenAIClient();
  if (!openaiClient) {
    throw new Error('OpenAI API key not configured');
  }
  
  try {
    const response = await openaiClient.chat.completions.create({
      model: "gpt-4o-mini",
      messages: [{ role: "user", content: prompt }],
      max_tokens: 100,
      temperature: 0.9, // Increased creativity to avoid duplicate content
      n: 1,
    });
    return response.choices[0].message.content.trim().replace(/^"|"$/g, '');
  } catch (error) {
    console.error('Error generating tweet text with OpenAI:', error);
    const truncated = summary.substring(0, maxLength - 3);
    const lastSpace = truncated.lastIndexOf(' ');
    return lastSpace > 0 ? truncated.substring(0, lastSpace) + '...' : truncated + '...';
  }
}

async function generateHashtags(summary) {
  if (!summary || !openai) return '#microplastics';
  try {
    const prompt = `Based on the following summary, generate 2-3 relevant and specific Twitter hashtags.
- Do NOT include the #microplastics hashtag, it will be added automatically.
- The hashtags should be concise and directly related to the key topics.
- Format them as a single string with spaces, like "#topicone #topictwo".

Summary: "${summary}"`;
    const openaiClient = getOpenAIClient();
    if (!openaiClient) {
      throw new Error('OpenAI API key not configured');
    }
    
    const response = await openaiClient.chat.completions.create({
      model: SUMMARY_MODEL, messages: [{ role: "user", content: prompt }], max_tokens: 20, temperature: 0.8, n: 1,
    });
    const cleanedHashtags = response.choices[0].message.content.trim().split(' ').filter(tag => tag.startsWith('#')).join(' ');
    return `#microplastics ${cleanedHashtags}`.trim();
  } catch (error) {
    console.error('Error generating hashtags with OpenAI:', error);
    return '#microplastics';
  }
}

async function generateTweetPreview(story) {
  if (!story || !story.id || !story.ai_summary) return "Could not generate tweet preview.";

  const hashtags = await generateHashtags(story.ai_summary);
  const storyUrl = `https://www.microplasticswatch.com/story/${story.id}`;
  
  const TWEET_LIMIT = 280;
  const TCO_URL_LENGTH = 23;

  const fixedPartsLength = TCO_URL_LENGTH + hashtags.length + 2;
  const maxTextLength = TWEET_LIMIT - fixedPartsLength;

  const tweetText = await generateTweetTextFromSummary(story.ai_summary, maxTextLength);
  
  return `${tweetText} ${hashtags} ${storyUrl}`;
}

async function processQueryAndSave(query) {
    const supabaseClient = getSupabaseClient();
    if (!supabaseClient) {
        console.warn('[processQueryAndSave] Supabase not configured, cannot process query');
        return { status: 'db_error', count: 0 };
    }
    console.log(`[processQueryAndSave] Starting query: "${query}"`);

    const googleResponse = await fetchArticlesFromGoogle(query, 10);
    if (!googleResponse.success) {
        if (googleResponse.error?.status === 429) return { status: 'quota_error', count: 0 };
        if (googleResponse.error?.status === 'TIMEOUT') return { status: 'google_timeout_error', count: 0 };
        return { status: 'google_api_error', count: 0 };
    }

    const articles = googleResponse.articles;
    if (!articles || articles.length === 0) {
        console.log(`[LOG] Google returned 0 results for query: "${query}"`);
        return { status: 'success', count: 0 };
    }
    console.log(`[processQueryAndSave] Google returned ${articles.length} results for query.`);

    // Fetch ALL existing URLs using pagination (Supabase has 1000 row hard limit)
    console.log('[processQueryAndSave] Fetching all existing URLs with pagination...');
    let allExistingUrls = [];
    const pageSize = 1000;
    let page = 0;
    
    // Get total count first
    const { count, error: countError } = await supabaseClient
        .from('latest_news')
        .select('*', { count: 'exact', head: true });
        
    if (countError) {
        console.error('[processQueryAndSave] DB error getting count:', countError.message);
        return { status: 'db_error', count: 0 };
    }
    
    // Fetch all URLs using pagination
    while (true) {
        const { data: pageData, error: urlFetchError } = await supabaseClient
            .from('latest_news')
            .select('url')
            .range(page * pageSize, (page + 1) * pageSize - 1);
            
        if (urlFetchError) {
            console.error('[processQueryAndSave] DB error fetching existing URLs:', urlFetchError.message);
            return { status: 'db_error', count: 0 };
        }
        
        if (!pageData || pageData.length === 0) break;
        
        allExistingUrls.push(...pageData);
        
        if (pageData.length < pageSize) break; // Last page
        page++;
    }
    
    const existingUrls = new Set(allExistingUrls.map(item => item.url));
    console.log(`[processQueryAndSave] Found ${existingUrls.size} existing URLs in the database (total count: ${count}).`);

    let newArticlesAdded = 0;
    for (const article of articles) {
        const { title, link: googleUrl, snippet } = article;

        if (!googleUrl || !googleUrl.startsWith('http')) {
            console.warn(`[LOG] Skipping invalid URL from Google: ${googleUrl}`);
            continue;
        }

        if (existingUrls.has(googleUrl)) {
            console.log(`[LOG] Skipping (already exists by Google URL): ${googleUrl}`);
            continue; 
        }

        // Use the enhanced URL resolver
        const finalUrl = await resolveGoogleShareUrl(googleUrl);
        
        if (finalUrl !== googleUrl) {
            console.log(`[LOG] Resolved URL: ${googleUrl} -> ${finalUrl}`);
        }

        if (existingUrls.has(finalUrl)) {
            console.log(`[LOG] Skipping (already exists by final URL): ${finalUrl}`);
            continue;
        }

        console.log(`[LOG] PROCESSING NEW ARTICLE: "${title}" (${finalUrl})`);

        try {
            console.log(`[LOG] Generating AI summary for: ${title}`);
            const summary = await summarizeText(title, snippet);
            
            console.log(`[LOG] Generating AI image for: ${title}`);
            let imageUrl = null;
            try {
                imageUrl = await generateAndStoreImage(title, finalUrl, summary);
            } catch (imageError) {
                console.warn(`[LOG] Image generation failed for: ${title}`, imageError.message);
            }
            
            const sourceHostname = new URL(finalUrl).hostname;

            const newItem = {
                url: finalUrl,
                title: title || 'Title not available',
                ai_summary: summary,
                ai_image_url: imageUrl,
                source: sourceHostname,
                processed_at: new Date().toISOString()
            };

            const { error: insertError } = await supabaseClient.from('latest_news').insert(newItem);

            if (insertError) {
                if (insertError.code === '23505') {
                    console.warn(`[processQueryAndSave] URL already exists (race condition): ${finalUrl}`);
                } else {
                    throw insertError;
                }
            } else {
                console.log(`[LOG] Successfully ADDED to DB: ${finalUrl}`);
                newArticlesAdded++;
                // Only add the final URL to prevent race conditions
                existingUrls.add(finalUrl);
            }
        } catch (error) {
            console.error(`[LOG] Error processing article "${title}" (${finalUrl}):`, error.message);
        }
    }
    
    console.log(`[processQueryAndSave] Finished query "${query}". Added ${newArticlesAdded} new articles.`);
    return { status: 'success', count: newArticlesAdded };
}

module.exports = {
  get supabase() { return getSupabaseClient(); },
  get openai() { return getOpenAIClient(); },
  SEARCH_QUERIES,
  fetchArticlesFromGoogle,
  summarizeText,
  generateAndStoreImage,
  buildImageGenerationPrompt,
  suggestSceneForImage,
  determineCulturalContext,
  briefForImage,
  generateTweetTextFromSummary,
  generateHashtags,
  generateTweetPreview,
  processQueryAndSave,
  resolveGoogleShareUrl,
}; 