const express = require('express');
const cors = require('cors');
const axios = require('axios');

const app = express();
const PORT = 3000;
const SOLR_BASE_URL = 'http://localhost:8983/solr';
const CORE_NAMES = ['profiles_core_1', 'profiles_core_2', 'profiles_core_3', 'profiles_core_4', 'profiles_core_5'];

// Enable debug mode
const DEBUG = process.env.DEBUG === 'true' || process.argv.includes('--debug');

// Middleware
app.use(cors());
app.use(express.json());

// Debug middleware (only if needed)
if (DEBUG) {
  app.use((req, res, next) => {
    console.log(`${req.method} ${req.path}`);
    next();
  });
}

// Helper function to build Solr query URL for a specific core
function buildSolrURL(params, coreName = 'profiles_v1') {
  const url = new URL(`${SOLR_BASE_URL}/${coreName}/select`);
  
  // Default parameters
  url.searchParams.set('wt', 'json');
  url.searchParams.set('rows', params.rows || 10);
  url.searchParams.set('start', params.start || 0);
  
  // Query parameters
  if (params.q) {
    url.searchParams.set('q', params.q);
  } else {
    url.searchParams.set('q', '*:*');
  }
  
  if (params.defType) {
    url.searchParams.set('defType', params.defType);
  }
  
  if (params.qf) {
    url.searchParams.set('qf', params.qf);
  }
  
  // Filter queries
  if (params.fq && Array.isArray(params.fq)) {
    params.fq.forEach(fq => {
      url.searchParams.append('fq', fq);
    });
  }
  
  // Faceting
  if (params.facet) {
    url.searchParams.set('facet', 'true');
    if (params.facetField) {
      url.searchParams.set('facet.field', params.facetField);
    }
  }
  
  return url.toString();
}

// Helper function to make Solr request to a single core
async function querySolr(params, coreName = 'profiles_v1') {
  try {
    const url = buildSolrURL(params, coreName);
    console.log('Solr URL:', url);
    
    const response = await axios.get(url);
    return response.data;
  } catch (error) {
    console.error('Solr query error:', error.message);
    throw new Error(`Solr query failed: ${error.message}`);
  }
}

// Helper function to query all cores and combine results
async function queryAllCores(params) {
  try {
    console.log('Querying all cores with params:', params);
    
    // Query all cores in parallel
    const promises = CORE_NAMES.map(coreName => 
      querySolr(params, coreName).catch(error => {
        console.error(`Error querying ${coreName}:`, error.message);
        return { response: { docs: [], numFound: 0 }, responseHeader: { status: 1 } };
      })
    );
    
    const results = await Promise.all(promises);
    
    // Combine results
    let combinedDocs = [];
    let totalFound = 0;
    let successfulCores = 0;
    
    results.forEach((result, index) => {
      if (result.responseHeader.status === 0) {
        combinedDocs = combinedDocs.concat(result.response.docs);
        totalFound += result.response.numFound;
        successfulCores++;
      }
    });
    
    console.log(`Successfully queried ${successfulCores}/${CORE_NAMES.length} cores`);
    console.log(`Total documents found: ${totalFound}`);
    
    // Sort combined results by score if available, otherwise by id
    combinedDocs.sort((a, b) => {
      if (a.score && b.score) {
        return b.score - a.score; // Higher score first
      }
      return (a.id || '').localeCompare(b.id || '');
    });
    
    // Apply pagination to combined results
    const start = params.start || 0;
    const rows = params.rows || 10;
    const paginatedDocs = combinedDocs.slice(start, start + rows);
    
    return {
      responseHeader: {
        status: successfulCores > 0 ? 0 : 1,
        QTime: 0
      },
      response: {
        numFound: totalFound,
        start: start,
        docs: paginatedDocs
      },
      coresQueried: successfulCores,
      totalCores: CORE_NAMES.length
    };
    
  } catch (error) {
    console.error('Error querying all cores:', error.message);
    throw new Error(`Multi-core query failed: ${error.message}`);
  }
}

// === Solr Boolean Parser Functions ===

function normalizeToken(tok) {
  return String(tok).trim();
}

function splitByTopLevel(str, op) {
  if (!str) return [];
  const parts = [];
  let depth = 0;
  let buf = '';
  const upOp = op.toUpperCase();
  const isWordChar = ch => /[A-Za-z0-9_]/.test(ch);

  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch === '(') {
      depth++;
      buf += ch;
      continue;
    }
    if (ch === ')') {
      depth = Math.max(0, depth - 1);
      buf += ch;
      continue;
    }
    if (depth === 0 && /[A-Za-z]/.test(ch)) {
      let j = i;
      while (j < str.length && isWordChar(str[j])) j++;
      const word = str.slice(i, j);
      if (word.toUpperCase() === upOp) {
        const prevChar = i > 0 ? str[i - 1] : ' ';
        const nextChar = j < str.length ? str[j] : ' ';
        const prevIsWord = isWordChar(prevChar);
        const nextIsWord = isWordChar(nextChar);
        if (!prevIsWord && !nextIsWord) {
          parts.push(buf.trim());
          buf = '';
          i = j - 1;
          continue;
        }
      }
    }
    buf += ch;
  }
  if (buf.trim() !== '') parts.push(buf.trim());
  return parts;
}

// Insert implicit ANDs where adjacency or commas imply it
function insertImplicitAnds(raw) {
  if (!raw) return raw;
  const tokenRegex = /\(|\)|\bAND\b|\bOR\b|"[^"]+"|,|[^\s(),()]+/ig;
  const tokens = String(raw).match(tokenRegex) || [];

  function classify(t) {
    if (t === '(') return 'LP';
    if (t === ')') return 'RP';
    if (t === ',') return 'COMMA';
    if (/^AND$/i.test(t)) return 'OP';
    if (/^OR$/i.test(t)) return 'OP';
    return 'VAL';
  }

  const out = [];
  let prevCls = null;

  for (let i = 0; i < tokens.length; i++) {
    const tk = tokens[i];
    const cls = classify(tk);

    if (i > 0) {
      if (cls === 'COMMA') {
        if (prevCls === 'VAL' || prevCls === 'RP') {
          out.push('AND');
          prevCls = 'OP';
        }
        continue;
      }

      const needAnd =
        (prevCls === 'VAL' && cls === 'VAL') ||
        ((prevCls === 'VAL' || prevCls === 'RP') && cls === 'LP') ||
        (prevCls === 'RP' && cls === 'VAL');

      if (needAnd) {
        out.push('AND');
        prevCls = 'OP';
      }
    }

    out.push(tk);
    prevCls = cls;
  }

  return out.join(' ').replace(/\s+/g, ' ').trim();
}

// Escape special Solr characters (but preserve wildcards)
function escapeSolrToken(token) {
  if (!token) return token;
  
  // Don't escape wildcards (* and ?) - they should work as wildcards
  const specialChars = /([+\-&|!(){}[\]^"~\\])/g;
  
  if (token.startsWith('"') && token.endsWith('"')) {
    const content = token.slice(1, -1);
    return `"${content.replace(specialChars, '\\$1')}"`;
  }
  
  return token.replace(specialChars, '\\$1');
}

function parseBooleanExpr(raw, fieldName = 'skills') {
  if (!raw || !String(raw).trim()) return null;

  let s = String(raw).replace(/\u00A0/g, ' ').trim();
  s = insertImplicitAnds(s);
  s = s.replace(/\bAND\b/ig, ' AND ').replace(/\bOR\b/ig, ' OR ');
  s = s.replace(/\s+/g, ' ').trim();

  if (s.startsWith('(') && s.endsWith(')')) {
    let depth = 0;
    let firstWrapClosesAt = -1;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (ch === '(') depth++;
      else if (ch === ')') {
        depth--;
        if (depth === 0) {
          firstWrapClosesAt = i;
          break;
        }
      }
    }
    if (firstWrapClosesAt === s.length - 1) {
      s = s.slice(1, -1).trim();
    }
  }

  const andParts = splitByTopLevel(s, 'AND');
  if (andParts.length > 1) {
    const solrParts = andParts.map(p => parseBooleanExpr(p, fieldName)).filter(Boolean);
    if (solrParts.length === 0) return null;
    if (solrParts.length === 1) return solrParts[0];
    return `(${solrParts.join(' AND ')})`;
  }

  const orParts = splitByTopLevel(s, 'OR');
  if (orParts.length > 1) {
    const solrParts = orParts.map(p => parseBooleanExpr(p, fieldName)).filter(Boolean);
    if (solrParts.length === 0) return null;
    if (solrParts.length === 1) return solrParts[0];
    return `(${solrParts.join(' OR ')})`;
  }

  let token = s.replace(/^\(+/, '').replace(/\)+$/, '').trim();
  if (!token) return null;

  if (token.startsWith('"') && token.endsWith('"')) {
    token = token.slice(1, -1);
  }

  const escapedToken = escapeSolrToken(token);
  
  if (fieldName === 'skills') {
    // Search across all skills fields
    return buildSkillsQuery(escapedToken);
  }
  
  return `${fieldName}:"${escapedToken}"`;
}

function buildSolrQuery(searchSkills, fieldName = 'skills') {
  if (!searchSkills) return null;
  
  if (Array.isArray(searchSkills)) {
    const tokens = searchSkills.map(t => normalizeToken(t)).filter(Boolean);
    if (tokens.length === 0) return null;
    if (tokens.length === 1) {
      const escapedToken = escapeSolrToken(tokens[0]);
      if (fieldName === 'skills') {
        // Search across all skills fields
        return buildSkillsQuery(escapedToken);
      }
      return `${fieldName}:"${escapedToken}"`;
    }
    const escapedTokens = tokens.map(t => escapeSolrToken(t));
    if (fieldName === 'skills') {
      // For multiple tokens with skills, we need to handle this differently
      const skillQueries = escapedTokens.map(token => buildSkillsQuery(token));
      return `(${skillQueries.join(' AND ')})`;
    }
    return `(${escapedTokens.map(t => `${fieldName}:"${t}"`).join(' AND ')})`;
  }
  
  if (typeof searchSkills === 'string') {
    return parseBooleanExpr(searchSkills, fieldName);
  }
  
  return null;
}

// Helper function to build query for skills field
function buildSkillsQuery(token) {
  return `skills:"${token}"`;
}

// === Skills Ranking and Percentage Calculation Functions ===

// Calculate skills match percentage between candidate and required skills
function calculateSkillsMatchPercentage(candidateSkills, requiredSkills) {
  if (!candidateSkills || !requiredSkills || requiredSkills.length === 0) {
    return 0;
  }

  // Normalize skills to lowercase for comparison
  const candidateSkillsSet = new Set(
    candidateSkills.map(skill => skill.toLowerCase().trim())
  );
  
  const requiredSkillsSet = new Set(
    requiredSkills.map(skill => skill.toLowerCase().trim())
  );

  // Count matches
  let matches = 0;
  for (const requiredSkill of requiredSkillsSet) {
    if (candidateSkillsSet.has(requiredSkill)) {
      matches++;
    }
  }

  // Calculate percentage
  return Math.round((matches / requiredSkillsSet.size) * 100);
}

// Calculate comprehensive candidate score with multiple factors
function calculateCandidateScore(candidate, requiredSkills, weights = {}) {
  const defaultWeights = {
    skillsMatch: 0.6,      // 60% weight for skills match
    solrScore: 0.2,        // 20% weight for Solr relevance score
    experience: 0.1,       // 10% weight for experience
    totalSkills: 0.1       // 10% weight for total skills count
  };
  
  const w = { ...defaultWeights, ...weights };
  
  // Skills match percentage
  const skillsMatchPct = calculateSkillsMatchPercentage(
    candidate.skills || [], 
    requiredSkills
  );
  
  // Normalize Solr score (assuming max score around 10)
  const normalizedSolrScore = Math.min((candidate.score || 0) / 10, 1) * 100;
  
  // Experience factor (years of experience)
  const experienceYears = candidate.inferred_years_experience || 0;
  const experienceScore = Math.min(experienceYears / 10, 1) * 100; // Cap at 10 years
  
  // Total skills count factor (more skills = better, but with diminishing returns)
  const totalSkills = candidate.skills ? candidate.skills.length : 0;
  const skillsCountScore = Math.min(totalSkills / 50, 1) * 100; // Cap at 50 skills
  
  // Calculate weighted score
  const finalScore = 
    (skillsMatchPct * w.skillsMatch) +
    (normalizedSolrScore * w.solrScore) +
    (experienceScore * w.experience) +
    (skillsCountScore * w.totalSkills);
  
  return {
    finalScore: Math.round(finalScore),
    skillsMatchPct,
    normalizedSolrScore,
    experienceScore,
    skillsCountScore,
    breakdown: {
      skillsMatch: skillsMatchPct,
      solrScore: normalizedSolrScore,
      experience: experienceScore,
      totalSkills: skillsCountScore
    }
  };
}

// Helper function to extract required skills from boolean query
function parseRequiredSkills(query) {
  // This extracts skills from boolean expressions
  const tokens = query.match(/"[^"]+"|[^\s()]+/g) || [];
  return tokens
    .filter(token => !['AND', 'OR', '(', ')'].includes(token.toUpperCase()))
    .map(token => token.replace(/"/g, '').trim())
    .filter(token => token.length > 0);
}

function validateBooleanExpr(raw) {
  const errors = [];
  if (!raw || !String(raw).trim()) {
    errors.push('Expression is empty');
    return { valid: false, errors };
  }

  const prepped = insertImplicitAnds(String(raw).replace(/\u00A0/g, ' ').trim());
  const tokenRegex = /\(|\)|\bAND\b|\bOR\b|"[^"]+"|[^\s()]+/ig;
  const tokens = prepped.match(tokenRegex);
  if (!tokens || tokens.length === 0) {
    errors.push('No tokens found');
    return { valid: false, errors };
  }

  let depth = 0;
  for (let i = 0; i < tokens.length; i++) {
    const tk = tokens[i];
    if (tk === '(') {
      depth++;
    } else if (tk === ')') {
      depth--;
      if (depth < 0) {
        errors.push(`Unmatched closing parenthesis at token index ${i}`);
        break;
      }
    }
  }
  if (depth > 0) errors.push('Unmatched opening parenthesis');

  if (errors.length > 0) return { valid: false, errors };

  function classify(t) {
    if (t === '(') return 'LP';
    if (t === ')') return 'RP';
    if (/^AND$/i.test(t)) return 'OP';
    if (/^OR$/i.test(t)) return 'OP';
    return 'VAL';
  }

  let prev = null;
  for (let i = 0; i < tokens.length; i++) {
    const tk = tokens[i];
    const cls = classify(tk);

    if (i === 0) {
      if (cls === 'OP' || cls === 'RP') {
        errors.push(`Expression must not start with operator or closing parenthesis (token: "${tk}")`);
      }
      prev = cls;
      continue;
    }

    if (cls === 'LP') {
      if (prev === 'VAL') {
        errors.push(`Missing operator before '(' at token index ${i}`);
      }
    } else if (cls === 'RP') {
      if (prev === 'OP') {
        errors.push(`Operator cannot be immediately before ')' at token index ${i}`);
      }
    } else if (cls === 'OP') {
      if (prev === 'OP' || prev === 'LP') {
        errors.push(`Operator '${tk}' at token index ${i} is not between two operands`);
      }
    } else if (cls === 'VAL') {
      if (prev === 'VAL' || prev === 'RP') {
        if (prev === 'VAL') errors.push(`Missing operator before "${tk}" at token index ${i}`);
        if (prev === 'RP') errors.push(`Missing operator between ')' and "${tk}" at token index ${i}`);
      }
    }

    prev = cls;
  }

  const lastCls = classify(tokens[tokens.length - 1]);
  if (lastCls === 'OP' || lastCls === 'LP') {
    errors.push('Expression must not end with an operator or an unmatched opening parenthesis');
  }

  return { valid: errors.length === 0, errors };
}

// Routes

// 1. Search by job title
app.get('/api/search/title', async (req, res) => {
  try {
    const { q, rows = 10, start = 0 } = req.query;
    
    if (!q) {
      return res.status(400).json({ error: 'Query parameter "q" is required' });
    }
    
    const params = {
      q: q,
      defType: 'edismax',
      qf: 'job_title',
      rows: parseInt(rows),
      start: parseInt(start)
    };
    
    const result = await queryAllCores(params);
    res.json(result);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 2. Filter by industry
app.get('/api/filter/industry', async (req, res) => {
  try {
    const { industry, rows = 10, start = 0 } = req.query;
    
    if (!industry) {
      return res.status(400).json({ error: 'Query parameter "industry" is required' });
    }
    
    const params = {
      q: '*:*',
      fq: [`industry:"${industry}"`],
      rows: parseInt(rows),
      start: parseInt(start)
    };
    
    const result = await queryAllCores(params);
    res.json(result);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 3. Filter by experience range
app.get('/api/filter/experience', async (req, res) => {
  try {
    const { min, max, rows = 10, start = 0 } = req.query;
    
    if (min === undefined || max === undefined) {
      return res.status(400).json({ error: 'Query parameters "min" and "max" are required' });
    }
    
    const params = {
      q: '*:*',
      fq: [`inferred_years_experience:[${min} TO ${max}]`],
      rows: parseInt(rows),
      start: parseInt(start)
    };
    
    const result = await queryAllCores(params);
    res.json(result);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 4. Combined search with all filters
app.get('/api/search/combined', async (req, res) => {
  try {
    const { 
      title, 
      industry, 
      expMin, 
      expMax, 
      booleanQuery,
      rows = 10, 
      start = 0 
    } = req.query;
    
    const params = {
      rows: parseInt(rows),
      start: parseInt(start)
    };
    
    // Build query
    if (booleanQuery) {
      params.q = booleanQuery;
      params.defType = 'edismax';
      params.qf = 'job_title';
    } else if (title) {
      params.q = title;
      params.defType = 'edismax';
      params.qf = 'job_title';
    } else {
      params.q = '*:*';
    }
    
    // Build filter queries
    const fq = [];
    if (industry) {
      fq.push(`industry:"${industry}"`);
    }
    if (expMin !== undefined && expMax !== undefined) {
      fq.push(`inferred_years_experience:[${expMin} TO ${expMax}]`);
    }
    
    if (fq.length > 0) {
      params.fq = fq;
    }
    
    const result = await queryAllCores(params);
    res.json(result);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 5. Get industry facets (for dropdown)
app.get('/api/facets/industries', async (req, res) => {
  try {
    const params = {
      q: '*:*',
      rows: 0,
      facet: true,
      facetField: 'industry'
    };
    
    const result = await queryAllCores(params);
    res.json(result);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 6. Get all profiles (with pagination)
app.get('/api/profiles', async (req, res) => {
  try {
    const { rows = 10, start = 0 } = req.query;
    
    const params = {
      q: '*:*',
      rows: parseInt(rows),
      start: parseInt(start)
    };
    
    const result = await queryAllCores(params);
    res.json(result);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 7. Boolean search query (enhanced with complex boolean parser)
app.get('/api/search/boolean', async (req, res) => {
  try {
    const { q, rows = 10, start = 0, field = 'skills' } = req.query;
    
    if (!q) {
      return res.status(400).json({ error: 'Query parameter "q" is required' });
    }
    
    // Validate the boolean expression first
    const validation = validateBooleanExpr(q);
    if (!validation.valid) {
      return res.status(400).json({ 
        error: 'Invalid boolean expression', 
        details: validation.errors 
      });
    }
    
    // Convert to Solr query
    const solrQuery = buildSolrQuery(q, field);
    
    if (!solrQuery) {
      return res.status(400).json({ error: 'Could not parse boolean expression' });
    }
    
    const params = {
      q: solrQuery,
      rows: parseInt(rows),
      start: parseInt(start)
    };
    
    const result = await queryAllCores(params);
    res.json({
      ...result,
      originalQuery: q,
      solrQuery: solrQuery,
      field: field
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 8. Advanced boolean search with skills field
app.get('/api/search/skills', async (req, res) => {
  try {
    const { q, rows = 10, start = 0 } = req.query;
    
    if (!q) {
      return res.status(400).json({ error: 'Query parameter "q" is required' });
    }
    
    // Validate the boolean expression first
    const validation = validateBooleanExpr(q);
    if (!validation.valid) {
      return res.status(400).json({ 
        error: 'Invalid boolean expression', 
        details: validation.errors 
      });
    }
    
    // Convert to Solr query for skills field
    const solrQuery = buildSolrQuery(q, 'skills');
    if (!solrQuery) {
      return res.status(400).json({ error: 'Could not parse boolean expression' });
    }
    
    const params = {
      q: solrQuery,
      rows: parseInt(rows),
      start: parseInt(start)
    };
    
    const result = await queryAllCores(params);
    res.json({
      ...result,
      originalQuery: q,
      solrQuery: solrQuery,
      field: 'skills'
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 9. Skills search with ranking and percentage calculation
app.get('/api/search/skills-ranked', async (req, res) => {
  try {
    const { q, rows = 10, start = 0, weights } = req.query;
    
    if (!q) {
      return res.status(400).json({ error: 'Query parameter "q" is required' });
    }
    
    // Parse required skills from query
    const requiredSkills = parseRequiredSkills(q);
    
    // Validate the boolean expression first
    const validation = validateBooleanExpr(q);
    if (!validation.valid) {
      return res.status(400).json({ 
        error: 'Invalid boolean expression', 
        details: validation.errors 
      });
    }
    
    // Convert to Solr query for skills field
    const solrQuery = buildSolrQuery(q, 'skills');
    if (!solrQuery) {
      return res.status(400).json({ error: 'Could not parse boolean expression' });
    }
    
    const params = {
      q: solrQuery,
      rows: parseInt(rows) * 2, // Get more results for better ranking
      start: parseInt(start)
    };
    
    const result = await queryAllCores(params);
    
    // Parse weights if provided
    let parsedWeights = {};
    if (weights) {
      try {
        parsedWeights = JSON.parse(weights);
      } catch (e) {
        console.warn('Invalid weights JSON, using defaults');
      }
    }
    
    // Calculate scores and rank candidates
    const rankedCandidates = result.response.docs.map(candidate => {
      const scoreData = calculateCandidateScore(candidate, requiredSkills, parsedWeights);
      return {
        ...candidate,
        matchScore: scoreData.finalScore,
        skillsMatchPercentage: scoreData.skillsMatchPct,
        scoreBreakdown: scoreData.breakdown
      };
    });
    
    // Sort by final score (highest first)
    rankedCandidates.sort((a, b) => b.matchScore - a.matchScore);
    
    // Apply pagination to ranked results
    const paginatedCandidates = rankedCandidates.slice(
      parseInt(start), 
      parseInt(start) + parseInt(rows)
    );
    
    res.json({
      responseHeader: result.responseHeader,
      response: {
        numFound: result.response.numFound,
        start: parseInt(start),
        docs: paginatedCandidates
      },
      originalQuery: q,
      solrQuery: solrQuery,
      requiredSkills: requiredSkills,
      rankingInfo: {
        totalCandidates: rankedCandidates.length,
        averageScore: Math.round(
          rankedCandidates.reduce((sum, c) => sum + c.matchScore, 0) / rankedCandidates.length
        )
      }
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Health check
app.get('/api/health', async (req, res) => {
  try {
    const result = await queryAllCores({ q: '*:*', rows: 0 });
    res.json({ 
      status: 'OK', 
      solr: 'connected',
      totalDocs: result.response.numFound 
    });
  } catch (error) {
    res.status(500).json({ 
      status: 'ERROR', 
      solr: 'disconnected',
      error: error.message 
    });
  }
});

// Start server
app.listen(PORT, () => {
  console.log(`🚀 Solr POC API server running on http://localhost:${PORT}`);
  console.log(`📊 Solr endpoint: ${SOLR_BASE_URL}`);
  
});
