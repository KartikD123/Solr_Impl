#!/usr/bin/env node

const fs = require('fs');
const path = require('path');
const axios = require('axios');

// Configuration
const INPUT_DIR = './extracted_profiles';
const SOLR_BASE_URL = 'http://localhost:8983/solr';
const CORE_NAMES = ['profiles_core_1', 'profiles_core_2', 'profiles_core_3', 'profiles_core_4', 'profiles_core_5'];
const BATCH_SIZE = 10000; // Import 1000 documents at a time

// Function to flatten profile data for Solr (comprehensive flattening)
function flattenProfile(profile) {
  // Create a clean copy without _id field
  const cleanProfile = { ...profile };
  delete cleanProfile._id; // Remove MongoDB _id field
  
  const flattened = {
    id: profile._id || profile.id || `profile_${Date.now()}_${Math.random()}`
  };
  
  // Function to convert date strings to ISO format
  function convertDate(dateStr) {
    if (!dateStr || typeof dateStr !== 'string') return dateStr;
    
    // If it's already in ISO format, return as is
    if (dateStr.includes('T') && dateStr.includes('Z')) return dateStr;
    
    // If it's in YYYY-MM format, add day and time
    if (/^\d{4}-\d{2}$/.test(dateStr)) {
      return `${dateStr}-01T00:00:00Z`;
    }
    
    // If it's in YYYY-MM-DD format, add time
    if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      return `${dateStr}T00:00:00Z`;
    }
    
    // If it's just a year, add month, day and time
    if (/^\d{4}$/.test(dateStr)) {
      return `${dateStr}-01-01T00:00:00Z`;
    }
    
    // Return as is if we can't parse it
    return dateStr;
  }
  
  // Recursive function to flatten nested objects
  function flattenObject(obj, prefix = '') {
    Object.keys(obj).forEach(key => {
      const value = obj[key];
      
      if (value === null || value === undefined) {
        // Skip null/undefined values
        return;
      }
      
      const fieldName = prefix ? `${prefix}_${key}` : key;
      
      if (Array.isArray(value)) {
        // For arrays, create multiple fields with indexed names
        value.forEach((item, index) => {
          if (typeof item === 'object' && item !== null) {
            // Recursively flatten nested objects in arrays
            flattenObject(item, `${fieldName}_${index}`);
          } else {
            // Simple array values - convert dates if needed
            const processedValue = (key.includes('date') || key.includes('updated')) ? convertDate(item) : item;
            flattened[`${fieldName}_${index}`] = processedValue;
          }
        });
      } else if (typeof value === 'object' && value !== null) {
        // Recursively flatten nested objects
        flattenObject(value, fieldName);
      } else {
        // Simple values - convert dates if needed
        const processedValue = (key.includes('date') || key.includes('updated')) ? convertDate(value) : value;
        flattened[fieldName] = processedValue;
      }
    });
  }
  
  // Flatten the entire profile
  flattenObject(cleanProfile);
  
  return flattened;
}

async function importBatchToCore(batch, coreName, batchNumber) {
  try {
    const solrUrl = `${SOLR_BASE_URL}/${coreName}/update?commit=true`;
    
    console.log(`📦 Importing batch ${batchNumber} to ${coreName} (${batch.length} documents)...`);
    
    // Convert batch to proper Solr JSON format
    const solrDocs = batch.map(doc => JSON.parse(doc));
    const solrPayload = {
      add: solrDocs
    };
    
    const response = await axios.post(solrUrl, JSON.stringify(solrPayload), {
      headers: {
        'Content-Type': 'application/json'
      }
    });
    
    if (response.data.responseHeader.status === 0) {
      console.log(`✅ Batch ${batchNumber} imported successfully to ${coreName}`);
      return true;
    } else {
      console.error(`❌ Error importing batch ${batchNumber} to ${coreName}:`, response.data.error);
      return false;
    }
  } catch (error) {
    console.error(`❌ Error importing batch ${batchNumber} to ${coreName}:`, error.message);
    if (error.response) {
      console.error(`   Response status: ${error.response.status}`);
      console.error(`   Response data:`, error.response.data);
    }
    return false;
  }
}

async function importCoreData(coreName, inputFile) {
  console.log(`\n🚀 Starting import for ${coreName} from ${inputFile}...`);
  
  if (!fs.existsSync(inputFile)) {
    console.error(`❌ Input file not found: ${inputFile}`);
    return false;
  }
  
  const MAX_PROFILES_PER_CORE = 460000; // Limit each core to exactly 460k profiles (2.3M ÷ 5)
  let batch = [];
  let totalImported = 0;
  let batchNumber = 1;
  
  try {
    // Use streaming to process large files
    const fileStream = fs.createReadStream(inputFile, { encoding: 'utf8' });
    const readline = require('readline');
    const rl = readline.createInterface({
      input: fileStream,
      crlfDelay: Infinity
    });
    
    console.log(`📊 Processing ${inputFile} with streaming (max ${MAX_PROFILES_PER_CORE.toLocaleString()} profiles)...`);
    
    for await (const line of rl) {
      if (line.trim()) {
        try {
          const profile = JSON.parse(line);
          const flattenedProfile = flattenProfile(profile);
          
          // Check if we've reached the exact limit
          if (totalImported >= MAX_PROFILES_PER_CORE) {
            console.log(`🛑 Reached exact limit of ${MAX_PROFILES_PER_CORE.toLocaleString()} profiles for ${coreName}`);
            break;
          }
          
          batch.push(JSON.stringify(flattenedProfile));
          
          // Process batch when it reaches BATCH_SIZE OR when we hit the limit
          if (batch.length >= BATCH_SIZE || totalImported + batch.length >= MAX_PROFILES_PER_CORE) {
            const success = await importBatchToCore(batch, coreName, batchNumber);
            if (success) {
              totalImported += batch.length;
              console.log(`✅ Batch ${batchNumber} imported: ${batch.length} documents (total: ${totalImported.toLocaleString()})`);
            } else {
              console.error(`❌ Failed to import batch ${batchNumber}`);
              return false;
            }
            
            batch = [];
            batchNumber++;
            
            // Check if we've reached the limit after processing this batch
            if (totalImported >= MAX_PROFILES_PER_CORE) {
              console.log(`🛑 Reached exact limit of ${MAX_PROFILES_PER_CORE.toLocaleString()} profiles for ${coreName}`);
              break;
            }
            
            // Log progress every 50 batches
            if (batchNumber % 50 === 0) {
              console.log(`   Progress: ${totalImported.toLocaleString()} documents imported...`);
            }
          }
        } catch (parseError) {
          console.error(`❌ Error parsing line: ${parseError.message}`);
          continue;
        }
      }
    }
    
    // Import remaining documents (if under limit)
    if (batch.length > 0 && totalImported + batch.length <= MAX_PROFILES_PER_CORE) {
      const success = await importBatchToCore(batch, coreName, batchNumber);
      if (success) {
        totalImported += batch.length;
      } else {
        console.error(`❌ Failed to import final batch ${batchNumber}`);
        return false;
      }
    }
    
    // Commit the changes (already done in importBatchToCore)
    console.log(`✅ All batches committed for ${coreName}`);
    
    console.log(`✅ Import complete for ${coreName}! Total documents imported: ${totalImported}`);
    return true;
    
  } catch (error) {
    console.error(`❌ Error importing ${coreName}:`, error.message);
    return false;
  }
}

async function importAllCores() {
  console.log('🚀 Starting import to all Solr cores...');
  console.log(`📊 Importing to ${CORE_NAMES.length} cores`);
  
  const results = [];
  
  for (const coreName of CORE_NAMES) {
    const inputFile = path.join(INPUT_DIR, `${coreName}.jsonl`);
    const success = await importCoreData(coreName, inputFile);
    results.push({ coreName, success });
    
    // Small delay between core imports
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
  
  // Summary
  console.log('\n📋 Import Summary:');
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

async function verifyImports() {
  console.log('\n🔍 Verifying imports...');
  
  try {
    const response = await axios.get(`${SOLR_BASE_URL}/admin/cores?action=STATUS&wt=json`);
    const cores = response.data.status;
    
    console.log('📊 Core statistics:');
    let totalDocs = 0;
    
    CORE_NAMES.forEach(coreName => {
      if (cores[coreName]) {
        const docCount = cores[coreName].index.numDocs;
        totalDocs += docCount;
        console.log(`   - ${coreName}: ${docCount.toLocaleString()} documents`);
      } else {
        console.log(`   - ${coreName}: NOT FOUND`);
      }
    });
    
    console.log(`\n📈 Total documents across all cores: ${totalDocs.toLocaleString()}`);
    console.log(`🎯 Expected: ${(460000 * 5).toLocaleString()} documents`);
    
    return totalDocs === (460000 * 5);
  } catch (error) {
    console.error('❌ Error verifying imports:', error.message);
    return false;
  }
}

// Run the import
if (require.main === module) {
  importAllCores()
    .then(async (results) => {
      const allSuccessful = results.every(r => r.success);
      
      if (allSuccessful) {
        console.log('\n🎉 All imports completed successfully!');
        
        // Verify imports
        const verified = await verifyImports();
        if (verified) {
          console.log('✅ All cores verified with correct document counts');
        } else {
          console.log('⚠️  Document counts may not match expected values');
        }
      } else {
        console.log('\n⚠️  Some imports failed');
      }
      
      process.exit(allSuccessful ? 0 : 1);
    })
    .catch((error) => {
      console.error('❌ Import script failed:', error);
      process.exit(1);
    });
}

module.exports = { importAllCores, importCoreData, flattenProfile };
