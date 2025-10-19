#!/usr/bin/env node

const axios = require('axios');

// Solr configuration
const SOLR_BASE_URL = 'http://localhost:8983/solr';
const CORE_NAMES = ['profiles_core_1', 'profiles_core_2', 'profiles_core_3', 'profiles_core_4', 'profiles_core_5'];

async function createSolrCore(coreName) {
  try {
    console.log(`🔧 Creating Solr core: ${coreName}...`);
    
    // First, let's check if we can copy from an existing core
    const existingCore = 'profiles_v1'; // Use existing core as template
    
    // Create collection using SolrCloud API
    const createUrl = `${SOLR_BASE_URL}/admin/collections?action=CREATE&name=${coreName}&configSet=_default&numShards=1&replicationFactor=1`;
    
    const response = await axios.get(createUrl);
    
    if (response.data.responseHeader.status === 0) {
      console.log(`✅ Core ${coreName} created successfully`);
      return true;
    } else {
      console.error(`❌ Error creating core ${coreName}:`, response.data);
      return false;
    }
  } catch (error) {
    if (error.response && error.response.status === 400 && error.response.data.error.msg.includes('already exists')) {
      console.log(`ℹ️  Core ${coreName} already exists, skipping...`);
      return true;
    } else {
      console.error(`❌ Error creating core ${coreName}:`, error.message);
      console.error(`   Full error:`, error.response?.data);
      return false;
    }
  }
}

async function createAllCores() {
  console.log('🚀 Starting Solr core creation...');
  console.log(`📊 Creating ${CORE_NAMES.length} cores: ${CORE_NAMES.join(', ')}`);
  
  const results = [];
  
  for (const coreName of CORE_NAMES) {
    const success = await createSolrCore(coreName);
    results.push({ coreName, success });
    
    // Small delay between core creations
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  
  // Summary
  console.log('\n📋 Core Creation Summary:');
  const successful = results.filter(r => r.success).length;
  const failed = results.filter(r => !r.success).length;
  
  console.log(`✅ Successful: ${successful}`);
  console.log(`❌ Failed: ${failed}`);
  
  if (failed > 0) {
    console.log('\n❌ Failed cores:');
    results.filter(r => !r.success).forEach(r => {
      console.log(`   - ${r.coreName}`);
    });
  }
  
  return results;
}

async function verifyCores() {
  console.log('\n🔍 Verifying created cores...');
  
  try {
    const response = await axios.get(`${SOLR_BASE_URL}/admin/cores?action=STATUS&wt=json`);
    const cores = response.data.status;
    
    console.log('📊 Available cores:');
    Object.keys(cores).forEach(coreName => {
      const core = cores[coreName];
      console.log(`   - ${coreName}: ${core.index.numDocs} documents`);
    });
    
    // Check if our cores exist
    const ourCores = CORE_NAMES.filter(name => cores[name]);
    console.log(`\n✅ Our cores found: ${ourCores.length}/${CORE_NAMES.length}`);
    
    return ourCores.length === CORE_NAMES.length;
  } catch (error) {
    console.error('❌ Error verifying cores:', error.message);
    return false;
  }
}

// Run the core creation
if (require.main === module) {
  createAllCores()
    .then(async (results) => {
      const allSuccessful = results.every(r => r.success);
      
      if (allSuccessful) {
        console.log('\n🎉 All cores created successfully!');
        
        // Verify cores
        const verified = await verifyCores();
        if (verified) {
          console.log('✅ All cores verified and ready for data import');
        } else {
          console.log('⚠️  Some cores may not be ready');
        }
      } else {
        console.log('\n⚠️  Some cores failed to create');
      }
      
      process.exit(allSuccessful ? 0 : 1);
    })
    .catch((error) => {
      console.error('❌ Core creation script failed:', error);
      process.exit(1);
    });
}

module.exports = { createAllCores, createSolrCore, verifyCores };
