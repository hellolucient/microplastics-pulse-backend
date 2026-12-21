const test = require('node:test');
const assert = require('node:assert/strict');
const {
  suggestSceneForImage,
  determineCulturalContext,
  buildImageGenerationPrompt,
  briefForImage,
} = require('../lib/coreLogic');

const MARINE_SCENE = 'a coast, harbor, river, fishing boat, or open water, not a laboratory';

const SCREENSHOT_ARTICLES = [
  {
    name: 'endocrine disruption',
    title: 'Microplastics, Endocrine Disruption, and Hormone-Responsive ...',
    url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC13876976/',
    summary: 'The article "Microplastics, Endocrine Disruption, and Hormone-Responsive." explores the pervasive issue of microplastic (MP) pollution and its potential health impacts, particularly concerning endocrine disruption. It highlights inhalation as a significant route of exposure to microplastics, which can lead to inflammation, oxidative stress, and cellular damage in human tissues. The article discusses various sources of microplastics, including everyday products such as water bottles and food packaging, which contribute to environmental contamination. Additionally, it examines how microplastics can interfere with hormone function, potentially exacerbating health issues related to reproductive and metabolic disorders. The findings suggest a pressing need for further research into the long-term effects of microplastic exposure on human health. Key terms such as "endocrine disruptors," "oxidative stress," and "cellular damage" are emphasized to enhance the article\'s searchability. Overall, the article serves as a critical reminder of the hidden dangers posed by microplastics in our environment and their implications for public health.',
    expectScene: /hormone or endocrine health/,
  },
  {
    name: 'brain and behavior',
    title: 'Effects of microplastics and nanoplastics on the brain and behavior',
    url: 'https://www.sciencedirect.com/science/article/pii/S0149763426004033',
    summary: 'The article "Effects of microplastics and nanoplastics on the brain and behavior" examines the significant impact of microplastics (MPs) and nanoplastics (NPs) on neurological health. Research indicates that these particles cause complex disruptions in neurotransmitter systems and enzymes critical for neurotransmission, which can lead to various forms of neurological dysfunction. For instance, exposure to NPs has been linked to alterations in dopamine and serotonin levels, potentially affecting mood and cognitive functions. The study highlights that common sources of microplastics include everyday products such as water bottles, food packaging, and synthetic textiles, which contribute to environmental contamination. Additionally, the article discusses the implications of these findings for public health, emphasizing the need for further research on the long-term effects of plastic exposure on human behavior and mental health. Overall, it calls for greater awareness and regulatory measures to mitigate the risks associated with plastic pollution, particularly in aquatic environments where these particles accumulate. The findings underscore the importance of addressing both environmental sources and health impacts of microplastics and nanoplastics.',
    expectScene: /neurological health/,
  },
  {
    name: 'atmospheric microplastics',
    title: 'Atmospheric microplastics: exposure, toxicity, and detrimental health ...',
    url: 'https://pubs.rsc.org/ra/article/13/11/7468/784962/Atmospheric-microplastics-exposure-toxicity-and',
    summary: 'The article titled "Atmospheric microplastics: exposure, toxicity, and detrimental health impacts" delves into the pervasive presence of microplastics (MPs) in various environments, highlighting their inevitable exposure to humans. These micro-particulate pollutants, commonly found in products such as water bottles and food packaging, pose significant health risks due to their widespread distribution in the atmosphere. The study emphasizes the potential toxicity of microplastics, which can lead to respiratory issues and other health complications when inhaled. Furthermore, the article discusses the sources of atmospheric microplastics, including industrial emissions and the degradation of larger plastic items. It also reviews current research on the biological effects of MPs, indicating a need for further investigation into their long-term health impacts. Overall, the findings underscore the urgent need for regulatory measures to mitigate microplastic pollution and protect public health. This comprehensive overview serves as a critical resource for understanding the environmental and health implications of microplastics.',
    expectScene: /outdoor air|indoor room/,
  },
  {
    name: 'human fertility',
    title: 'Microplastics and human fertility: A comprehensive review of their ...',
    url: 'https://www.sciencedirect.com/science/article/pii/S0147651325012849',
    summary: 'The article "Microplastics and human fertility: A comprehensive review of their effects" presents a thorough examination of the presence and impact of microplastics on reproductive health. It highlights the growing body of evidence demonstrating the accumulation of microplastics in the human body, particularly in reproductive organs. Recent studies indicate that microplastics, commonly found in products such as water bottles and food packaging, may disrupt hormonal balance and impair fertility. The review discusses various sources of microplastics, including environmental pollution and consumer products, emphasizing their pervasive nature in everyday life. Furthermore, it outlines the potential mechanisms through which microplastics could affect reproductive health, such as oxidative stress and inflammation. The findings underscore the urgent need for further research to fully understand the implications of microplastics on human fertility and to develop strategies to mitigate their impact. This comprehensive overview serves as a critical resource for researchers and policymakers concerned with health impacts and environmental sustainability.',
    expectScene: /clinic, nursery, or everyday family setting/,
  },
  {
    name: 'UNEP annual report',
    title: 'Annual Report 2025 | UNEP - UN Environment Programme',
    url: 'https://www.unep.org/en/publications/report/annual-report-2025',
    summary: 'The "Annual Report 2025 | UNEP - UN Environment Programme" highlights the critical role of multilateralism in addressing global environmental challenges. The report emphasizes UNEP\'s unique capability to unite nations in combating pollution, climate change, and biodiversity loss. Key initiatives include efforts to reduce plastic pollution in oceans, promote sustainable food packaging, and enhance air quality management. The report outlines significant health impacts associated with environmental degradation, such as respiratory diseases linked to air pollution and the effects of hazardous waste on communities. Additionally, UNEP showcases successful collaborations with member states to implement policies that support sustainable development goals. By focusing on collective action, the report underscores the importance of international cooperation in fostering a healthier planet for future generations. Overall, the document serves as a vital resource for understanding the urgent need for coordinated environmental strategies and the multifaceted approach UNEP employs to achieve these goals.',
    expectScene: /meeting, city street, or public building/,
  },
  {
    name: 'bone health',
    title: 'Exploring the relationship between microplastic exposure and bone ...',
    url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC13178428/',
    summary: 'The article "Exploring the relationship between microplastic exposure and bone health" investigates the emerging concerns surrounding the presence of microplastics in human bones. A 2025 study highlighted in the article found microplastic-like particles within human bone tissue, raising critical questions about the potential health impacts of these pollutants. The research emphasizes the need for enhanced clinical surveillance and a prioritization of studies focused on the long-term effects of microplastic exposure. Key areas of concern include the sources of microplastics, such as water bottles and food packaging, which contribute to environmental contamination. The article discusses potential health implications, including inflammation and structural changes in bone density, as well as the mechanisms by which microplastics may affect skeletal health. Keywords such as "microplastics," "bone health," and "environmental pollutants" are essential for understanding the broader context of this research. Overall, the findings underscore the urgent need for further investigation into the relationship between microplastics and human health, particularly regarding vulnerable populations.',
    expectScene: /bone or joint health/,
  },
  {
    name: 'mullet biomarkers',
    title: 'Oxidative stress biomarkers in two resident species, mullet (Mugil ...',
    url: 'https://www.sciencedirect.com/science/article/abs/pii/S0166445X04002796',
    summary: 'The article titled "Oxidative stress biomarkers in two resident species, mullet (Mugil .)" investigates the relationship between tissue concentrations of specific contaminants, such as polychlorinated biphenyls (PCBs) and dichlorodiphenyltrichloroethane (DDT), and the levels of antioxidant defenses and oxidative damage in two fish species. The study highlights how these contaminants, commonly found in various environmental sources, including industrial runoff and agricultural practices, can lead to significant oxidative stress in aquatic organisms. By measuring biomarkers of oxidative stress, the research aims to establish a correlation between pollutant exposure and the physiological impacts on fish health. The findings suggest that elevated levels of PCBs and DDT are associated with increased oxidative damage, potentially affecting the overall health and survival of mullet and other resident fish species. This research underscores the importance of monitoring environmental pollutants and their effects on marine ecosystems, particularly in relation to food safety and public health. The implications of these findings extend to various sectors, including fisheries management and environmental policy, emphasizing the need for effective regulations to mitigate contaminant exposure in aquatic environments.',
    expectScene: /coast, harbor, river, fishing boat, or open water/,
    marine: true,
  },
  {
    name: 'wildfires',
    title: 'Wildfires - World Health Organization (WHO)',
    url: 'https://www.who.int/news-room/fact-sheets/detail/wildfires-and-health',
    summary: 'The World Health Organization (WHO) article on wildfires highlights the significant health impacts associated with these environmental disasters. Notable examples from 2018 and 2025 illustrate the increasing frequency and severity of wildfires, which can lead to extensive smoke conditions. During such events, individuals are advised to minimize exposure to particulate matter, as inhalation can cause respiratory issues and exacerbate pre-existing health conditions. The article emphasizes the importance of public awareness and preparedness, particularly in vulnerable populations such as children and the elderly. Additionally, it discusses the broader environmental sources of wildfires, including climate change, deforestation, and land management practices. The WHO also underscores the need for effective policy measures and community resilience strategies to mitigate the adverse health effects associated with wildfire smoke. Overall, the article serves as a critical resource for understanding the intersection of environmental health and public safety in the context of wildfires.',
    expectScene: /wildfire haze|outdoor air|indoor room/,
  },
  {
    name: 'UV-328',
    title: 'UV-328 - ECHA',
    url: 'https://www.echa.europa.eu/documents/10162/1e3c75bd-5cf1-2a93-5391-75df065a07a7',
    summary: 'The article titled "UV-328 - ECHA" discusses the chemical compound UV-328, which is commonly used as a UV stabilizer in various products. This compound is prevalent in furniture, construction materials, and food packaging, contributing to the durability and longevity of these items. Additionally, UV-328 finds applications in wood products, leather, textiles, and cosmetics, highlighting its versatility across different industries. However, concerns have been raised regarding the health impacts and environmental sources associated with UV-328. Studies indicate that this chemical may pose risks to human health and ecosystems, prompting regulatory scrutiny. The European Chemicals Agency (ECHA) is actively assessing these risks to determine appropriate regulatory measures. As a result, UV-328 has become a focal point in discussions about chemical safety and environmental protection. The article emphasizes the importance of monitoring and managing the use of such substances in consumer products.',
    expectScene: /meeting, city street, or public building|kitchen, market, meal, or packaged food|indoor room/,
  },
];

function sceneFor(article) {
  return suggestSceneForImage(article.title, briefForImage(article.summary));
}

test('screenshot articles map to topic-accurate scenes', () => {
  for (const article of SCREENSHOT_ARTICLES) {
    const scene = sceneFor(article);
    assert.match(scene, article.expectScene, `${article.name} mapped to unexpected scene: ${scene}`);
    if (article.marine) {
      assert.equal(scene, MARINE_SCENE, `${article.name} should keep a marine scene`);
    } else {
      assert.notEqual(scene, MARINE_SCENE, `${article.name} should not use a marine scene`);
    }
  }
});

test('marine scenes trigger only for genuinely marine articles', () => {
  const marineTitle = 'From Pollution to Solution: A global assessment of marine litter and ...';
  const marineSummary = 'The assessment of marine litter highlights plastic waste, fishing gear, and coastal communities that rely on clean oceans.';
  assert.equal(suggestSceneForImage(marineTitle, marineSummary), MARINE_SCENE);

  const brain = SCREENSHOT_ARTICLES.find((article) => article.name === 'brain and behavior');
  assert.notEqual(sceneFor(brain), MARINE_SCENE);

  const unep = SCREENSHOT_ARTICLES.find((article) => article.name === 'UNEP annual report');
  assert.notEqual(sceneFor(unep), MARINE_SCENE);
});

test('substring collisions do not select marine, air, farm, or policy scenes', () => {
  const summary = 'Further research into chronic disease is needed. The review is fair and notes a flaw in earlier work.';

  assert.equal(
    suggestSceneForImage('Microplastics overview', summary),
    'the most literal place named by the article. Use a laboratory only when the article is about an experiment'
  );
  assert.notEqual(suggestSceneForImage('Research methods for microplastics', summary), MARINE_SCENE);
  assert.notEqual(suggestSceneForImage('Chronic disease review', summary), MARINE_SCENE);
  assert.doesNotMatch(suggestSceneForImage('A fair comparison of methods', 'The sample was prepared carefully.'), /outdoor air|indoor room/);
  assert.doesNotMatch(suggestSceneForImage('A flaw in the assay design', 'The laboratory assay used a microscope.'), /meeting, city street, or public building/);
  assert.doesNotMatch(suggestSceneForImage('Microplastics in consumer products', summary), /farm, field, soil, or greenhouse/);
  assert.notEqual(suggestSceneForImage('An emerging driver of joint inflammation', summary), MARINE_SCENE);
  assert.doesNotMatch(suggestSceneForImage('World Health Organization briefing', summary), /quiet clinic or a person in everyday life, with no graphic anatomy/);
  assert.doesNotMatch(suggestSceneForImage('Macrophage bioenergetics impairing immunity', summary), /outdoor air|indoor room/);
});

test('passing summary mentions do not override the title topic', () => {
  const scene = suggestSceneForImage(
    'Effects of microplastics and nanoplastics on the brain and behavior',
    'Research indicates neurological harm. These particles accumulate in aquatic environments and oceans.'
  );
  assert.match(scene, /neurological health/);
  assert.notEqual(scene, MARINE_SCENE);

  const policyScene = suggestSceneForImage(
    'Annual Report 2025 | UNEP - UN Environment Programme',
    'Key initiatives include efforts to reduce plastic pollution in oceans.'
  );
  assert.match(policyScene, /meeting, city street, or public building/);
});

test('cultural context ignores substring and domain false positives', () => {
  assert.equal(
    determineCulturalContext('Bone health study', 'https://pmc.ncbi.nlm.nih.gov/articles/PMC13178428/', '').context,
    'Global'
  );
  assert.equal(
    determineCulturalContext('Wildfires - World Health Organization (WHO)', 'https://www.who.int/news-room/fact-sheets/detail/wildfires-and-health', '').context,
    'Global'
  );
  assert.equal(
    determineCulturalContext('Reproductive risks of microplastics', 'https://www.thelancet.com/pdfs/journals/ebiom/example.pdf', '').context,
    'Global'
  );
  assert.equal(
    determineCulturalContext('Gut health review', 'https://www.sciencedirect.com/science/article/pii/example', 'irritable bowel syndrome is discussed.').context,
    'Global'
  );
  assert.equal(
    determineCulturalContext('Ukraine plastics monitoring', 'https://example.com/story', '').context,
    'Global'
  );
  assert.equal(
    determineCulturalContext('Product usage patterns', 'https://example.com/story', '').context,
    'Global'
  );
  assert.equal(
    determineCulturalContext('Microplastic content of toothpastes from India', 'https://www.tandfonline.com/doi/full/example', '').context,
    'Indian'
  );
  assert.equal(
    determineCulturalContext('Coastal monitoring', 'https://www.bbc.co.uk/news/example', '').context,
    'British'
  );
});

test('image prompt no longer seeds marine examples for unrelated articles', () => {
  const brain = SCREENSHOT_ARTICLES.find((article) => article.name === 'brain and behavior');
  const prompt = buildImageGenerationPrompt(brain.title, brain.url, brain.summary);

  assert.doesNotMatch(prompt, /oysters/i);
  assert.doesNotMatch(prompt, /A boat/);
  assert.match(prompt, /neurological health/);
  assert.doesNotMatch(prompt, /fishing boat/);
});

const GLOBAL_VARIETY_ARTICLES = [
  ...SCREENSHOT_ARTICLES.filter((article) => !article.marine && article.name !== 'UV-328'),
  {
    name: 'endocrine disruptors 2026',
    title: 'State of the Science of Endocrine-Disrupting Chemicals 2026',
    url: 'https://www.who.int/publications/i/item/example-edc-2026',
    summary: 'The report reviews endocrine-disrupting chemicals and hormone health, including everyday exposure from consumer products.',
  },
  {
    name: 'lactiplantibacillus',
    title: 'Lactiplantibacillus plantarum PDO and the gut microbiome',
    url: 'https://www.sciencedirect.com/science/article/pii/Sexamplegut',
    summary: 'The article examines Lactiplantibacillus plantarum and digestive health, including gut microbiome changes after microplastic exposure.',
  },
  {
    name: 'cardiotoxicity',
    title: 'Cardiotoxicity of Microplastics: An Emerging Cardiovascular Risk',
    url: 'https://www.ahajournals.org/doi/example-cardiotoxicity',
    summary: 'The review links microplastic exposure to cardiovascular risk, inflammation, and heart health.',
  },
];

function promptSection(prompt, heading) {
  const match = prompt.match(new RegExp(`${heading}:\\n([\\s\\S]*?)(?:\\n\\n[A-Z][A-Z ]+:|\\nNo text anywhere|$)`));
  return match ? match[1].trim() : '';
}

test('global articles get varied people, demographics, and composition cues', () => {
  const prompts = GLOBAL_VARIETY_ARTICLES.map((article) => ({
    name: article.name,
    prompt: buildImageGenerationPrompt(article.title, article.url, article.summary),
    context: determineCulturalContext(article.title, article.url, briefForImage(article.summary)).context,
  }));

  for (const item of prompts) {
    assert.equal(item.context, 'Global', `${item.name} should stay in Global context`);
    assert.doesNotMatch(item.prompt, /natural mix of people/i);
  }

  const peopleSections = prompts.map((item) => promptSection(item.prompt, 'PEOPLE'));
  const compositionSections = prompts.map((item) => promptSection(item.prompt, 'COMPOSITION'));
  const uniquePeople = new Set(peopleSections);
  const uniqueCompositions = new Set(compositionSections);

  assert.ok(uniquePeople.size >= 4, `expected varied PEOPLE cues, got ${uniquePeople.size}`);
  assert.ok(uniqueCompositions.size >= 4, `expected varied COMPOSITION cues, got ${uniqueCompositions.size}`);
  assert.ok(peopleSections.some((section) => /Do not include any people/i.test(section)), 'some global articles should be object-focused with no people');
  assert.ok(peopleSections.some((section) => /Include exactly one person/i.test(section)), 'some global articles should cast one person');
  assert.ok(peopleSections.some((section) => /\bman\b/i.test(section)), 'global casting should include men');
  assert.ok(peopleSections.some((section) => /\bwoman\b/i.test(section)), 'global casting should include women');
  assert.ok(peopleSections.some((section) => /young adult/i.test(section)), 'global casting should include young adults');
  assert.ok(peopleSections.some((section) => /middle-aged/i.test(section)), 'global casting should include middle-aged adults');
  assert.ok(peopleSections.some((section) => /older adult/i.test(section)), 'global casting should include older adults');

  const backgrounds = ['Black', 'white', 'East Asian', 'South Asian', 'Middle Eastern', 'Hispanic or Latino'];
  const seenBackgrounds = backgrounds.filter((background) => peopleSections.some((section) => section.includes(background)));
  assert.ok(seenBackgrounds.length >= 3, `expected varied global backgrounds, saw: ${seenBackgrounds.join(', ') || 'none'}`);
});

test('regional articles cast people who belong to that place', () => {
  const regionalArticles = [
    {
      title: 'Microplastics in Kenyan drinking water',
      url: 'https://example.com/kenya-water',
      context: 'Kenyan',
      people: /Kenyan/,
    },
    {
      title: 'Plastic waste monitoring in Nairobi clinics',
      url: 'https://example.com/nairobi-clinics',
      context: 'Kenyan',
      people: /Kenyan/,
    },
    {
      title: 'Microplastic exposure across sub-Saharan Africa',
      url: 'https://example.com/ssa-plastics',
      context: 'Sub-Saharan African',
      people: /sub-Saharan Africa/,
    },
    {
      title: 'Bottled water survey in Lagos markets',
      url: 'https://example.com/lagos-water',
      context: 'Nigerian',
      people: /Nigerian/,
    },
    {
      title: 'Microplastics in Japanese seafood markets',
      url: 'https://www.asahi.com/example',
      context: 'Japanese',
      people: /Japanese/,
    },
    {
      title: 'Microplastic content of toothpastes from India',
      url: 'https://www.tandfonline.com/doi/full/example',
      context: 'Indian',
      people: /Indian/,
    },
    {
      title: 'Packaging waste policy in South Asia',
      url: 'https://example.com/south-asia-packaging',
      context: 'South Asian',
      people: /South Asian/,
    },
    {
      title: 'River plastic leakage in Latin America',
      url: 'https://example.com/latam-rivers',
      context: 'Latin American',
      people: /Latin American/,
    },
    {
      title: 'Coastal cleanup crews in Brazil',
      url: 'https://example.com/brazil-coast',
      context: 'Brazilian',
      people: /Brazilian/,
    },
  ];

  for (const article of regionalArticles) {
    const context = determineCulturalContext(article.title, article.url, '');
    const prompt = buildImageGenerationPrompt(article.title, article.url, 'The article reports local findings about plastic pollution and public health.');
    assert.equal(context.context, article.context, `${article.title} mapped to ${context.context}`);
    assert.match(prompt, article.people, `${article.title} prompt missing regional people cue`);
    assert.doesNotMatch(prompt, /natural mix of people/i);
    assert.doesNotMatch(prompt, /Black|East Asian|Hispanic or Latino|Middle Eastern/, `${article.title} should not use Global demographic rotation`);
  }
});

test('regional matching keeps whole-word discipline and avoids substring false positives', () => {
  assert.equal(determineCulturalContext('Indiana plastics recycling update', 'https://example.com/story', '').context, 'Global');
  assert.equal(determineCulturalContext('A chairman reviews packaging rules', 'https://example.com/story', '').context, 'Global');
  assert.equal(determineCulturalContext('Woman-led cleanup volunteer notes', 'https://example.com/story', '').context, 'Global');
  assert.equal(determineCulturalContext('Ukraine plastics monitoring', 'https://example.com/story', '').context, 'Global');
  assert.equal(determineCulturalContext('Research methods for microplastics', 'https://example.com/story', '').context, 'Global');
  assert.equal(determineCulturalContext('Coastal monitoring', 'https://startup.co/story', '').context, 'Global');
  assert.equal(determineCulturalContext('Kenya river plastics survey', 'https://example.com/story', '').context, 'Kenyan');
  assert.equal(determineCulturalContext('Nigeria market packaging study', 'https://example.com/story', '').context, 'Nigerian');
  assert.equal(determineCulturalContext('South African wastewater plants', 'https://example.com/story', '').context, 'South African');
  assert.equal(
    determineCulturalContext(
      'UV-328 - ECHA',
      'https://www.echa.europa.eu/documents/10162/example',
      'The European Chemicals Agency is assessing UV-328.'
    ).context,
    'European'
  );
  assert.equal(determineCulturalContext('South Asia drinking water report', 'https://example.com/story', '').context, 'South Asian');
  assert.equal(determineCulturalContext('Latin America plastics treaty talks', 'https://example.com/story', '').context, 'Latin American');
  assert.notEqual(determineCulturalContext('Latin America plastics treaty talks', 'https://example.com/story', '').context, 'American');
});

test('image prompts forbid floating diagrams, infographics, and overlays', () => {
  const gut = GLOBAL_VARIETY_ARTICLES.find((article) => article.name === 'lactiplantibacillus');
  const prompt = buildImageGenerationPrompt(gut.title, gut.url, gut.summary);

  assert.match(prompt, /NO FLOATING DIAGRAMS, HOLOGRAMS, INFOGRAPHICS, OR OVERLAYS/);
  assert.match(prompt, /gut-brain graphics/);
  assert.match(prompt, /Strictly real-world editorial photography/);
  assert.match(prompt, /plastic salad container/);
  assert.doesNotMatch(prompt, /natural mix of people/i);
});
