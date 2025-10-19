#!/usr/bin/env node

const axios = require('axios');

const SOLR_BASE_URL = 'http://localhost:8983/solr';
const ALL_CORES = ['profiles_core_1', 'profiles_core_2', 'profiles_core_3', 'profiles_core_4', 'profiles_core_5'];

async function clearAllCores() {
  console.log('🧹 Clearing ALL 5 cores...');
  
  for (const coreName of ALL_CORES) {
    try {
      console.log(`🗑️  Clearing ${coreName}...`);
      const response = await axios.post(`${SOLR_BASE_URL}/${coreName}/update?commit=true`, 
        JSON.stringify({"delete": {"query": "*:*"}}), 
        { headers: { 'Content-Type': 'application/json' } }
      );
      
      if (response.data.responseHeader.status === 0) {
        console.log(`✅ ${coreName} cleared successfully`);
      } else {
        console.error(`❌ Failed to clear ${coreName}:`, response.data);
      }
    } catch (error) {
      console.error(`❌ Error clearing ${coreName}:`, error.message);
    }
  }
  
  console.log('\n🎉 All cores cleared!');
  
  // Verify all cores are empty
  console.log('\n🔍 Verifying all cores are empty...');
  for (const coreName of ALL_CORES) {
    try {
      const response = await axios.get(`${SOLR_BASE_URL}/${coreName}/select?q=*:*&rows=0&wt=json`);
      console.log(`📊 ${coreName}: ${response.data.response.numFound} documents`);
    } catch (error) {
      console.error(`❌ Error checking ${coreName}:`, error.message);
    }
  }
}

if (require.main === module) {
  clearAllCores().catch(error => {
    console.error('❌ Script failed:', error);
    process.exit(1);
  });
}
