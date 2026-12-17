const DEPARTMENT_RULES = [
  {
    name: 'Waste Management',
    terms: ['waste', 'refuse', 'bin', 'rubbish', 'garbage', 'sanitation', 'collection'],
  },
  {
    name: 'Roads and Drainage',
    terms: ['road', 'pothole', 'drain', 'gutter', 'bridge', 'street', 'traffic'],
  },
  {
    name: 'Works and Physical Planning',
    terms: ['building', 'planning', 'permit', 'construction', 'site', 'development'],
  },
  {
    name: 'Revenue and Finance',
    terms: ['tax', 'levy', 'fee', 'payment', 'revenue', 'rate', 'invoice'],
  },
  {
    name: 'Social Welfare',
    terms: ['welfare', 'child', 'family', 'disability', 'elderly', 'vulnerable'],
  },
  {
    name: 'Environmental Health',
    terms: ['pollution', 'environment', 'pest', 'fumigation', 'toilet', 'sewage'],
  },
  {
    name: 'Public Health',
    terms: ['clinic', 'hospital', 'health', 'medical', 'disease', 'mosquito'],
  },
];

function classifyComplaint({ category = '', description = '', location = '' }) {
  const categoryMatch = DEPARTMENT_RULES.find((rule) => rule.name === category);
  if (categoryMatch) {
    return {
      departmentName: categoryMatch.name,
      confidence: 0.95,
      status: 'succeeded',
      explanation: 'Recommended from the citizen-selected approved service area.',
    };
  }

  const text = `${category} ${description} ${location}`.toLowerCase();
  const matches = DEPARTMENT_RULES
    .map((rule) => ({
      ...rule,
      score: rule.terms.reduce((total, term) => total + (text.includes(term) ? 1 : 0), 0),
    }))
    .filter((rule) => rule.score > 0)
    .sort((left, right) => right.score - left.score);

  if (matches.length === 0) {
    return {
      departmentName: 'Other / Manual Review',
      confidence: 0,
      status: 'manual_review',
      explanation: 'No reliable department match was found; a person must review this complaint.',
    };
  }
  if (matches.length > 1 && matches[0].score === matches[1].score) {
    return {
      departmentName: 'Other / Manual Review',
      confidence: 0,
      status: 'low_confidence',
      explanation: 'Multiple department matches were equally strong; a person must review this complaint.',
    };
  }

  return {
    departmentName: matches[0].name,
    confidence: Math.min(0.9, 0.55 + (matches[0].score * 0.1)),
    status: 'succeeded',
    explanation: 'Recommended from approved keyword rules; confirm before assigning.',
  };
}

module.exports = { classifyComplaint, DEPARTMENT_RULES };
