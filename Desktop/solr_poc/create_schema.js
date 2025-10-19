#!/usr/bin/env node

const fs = require('fs');
const path = require('path');
const axios = require('axios');

// Configuration
const SOLR_BASE_URL = 'http://localhost:8983/solr';
const CORE_NAMES = ['profiles_core_1', 'profiles_core_2', 'profiles_core_3', 'profiles_core_4', 'profiles_core_5'];
const SCHEMA_FILE = './profiles_schema_correct_flattened.xml';

// Schema content
const SCHEMA_CONTENT = `<?xml version="1.0" encoding="UTF-8"?>
<schema name="profiles-schema-correct-flattened" version="1.7">
  <!-- Unique key field -->
  <uniqueKey>id</uniqueKey>
  
  <!-- Field Types -->
  <fieldType name="string" class="solr.StrField" sortMissingLast="true" docValues="true"/>
  <fieldType name="strings" class="solr.StrField" sortMissingLast="true" docValues="true" multiValued="true"/>
  <fieldType name="boolean" class="solr.BoolField" sortMissingLast="true" docValues="true"/>
  <fieldType name="booleans" class="solr.BoolField" sortMissingLast="true" docValues="true" multiValued="true"/>
  <fieldType name="int" class="solr.TrieIntField" docValues="true" precisionStep="0" positionIncrementGap="0"/>
  <fieldType name="ints" class="solr.TrieIntField" docValues="true" precisionStep="0" positionIncrementGap="0" multiValued="true"/>
  <fieldType name="long" class="solr.TrieLongField" docValues="true" precisionStep="0" positionIncrementGap="0"/>
  <fieldType name="longs" class="solr.TrieLongField" docValues="true" precisionStep="0" positionIncrementGap="0" multiValued="true"/>
  <fieldType name="float" class="solr.TrieFloatField" docValues="true" precisionStep="0" positionIncrementGap="0"/>
  <fieldType name="floats" class="solr.TrieFloatField" docValues="true" precisionStep="0" positionIncrementGap="0" multiValued="true"/>
  <fieldType name="double" class="solr.TrieDoubleField" docValues="true" precisionStep="0" positionIncrementGap="0"/>
  <fieldType name="doubles" class="solr.TrieDoubleField" docValues="true" precisionStep="0" positionIncrementGap="0" multiValued="true"/>
  <fieldType name="date" class="solr.TrieDateField" docValues="true" precisionStep="0" positionIncrementGap="0"/>
  <fieldType name="dates" class="solr.TrieDateField" docValues="true" precisionStep="0" positionIncrementGap="0" multiValued="true"/>
  
  <!-- Text field types for searchable content -->
  <fieldType name="text_general" class="solr.TextField" positionIncrementGap="100">
    <analyzer type="index">
      <tokenizer class="solr.StandardTokenizerFactory"/>
      <filter class="solr.StopFilterFactory" ignoreCase="true" words="stopwords.txt"/>
      <filter class="solr.LowerCaseFilterFactory"/>
    </analyzer>
    <analyzer type="query">
      <tokenizer class="solr.StandardTokenizerFactory"/>
      <filter class="solr.StopFilterFactory" ignoreCase="true" words="stopwords.txt"/>
      <filter class="solr.SynonymFilterFactory" synonyms="synonyms.txt" ignoreCase="true" expand="true"/>
      <filter class="solr.LowerCaseFilterFactory"/>
    </analyzer>
  </fieldType>
  
  <!-- Location field type for geo coordinates -->
  <fieldType name="location" class="solr.LatLonPointSpatialField" docValues="true"/>
  
  <!-- Dynamic field patterns for flattened data -->
  <!-- These patterns will match the flattened field names from your import script -->
  <dynamicField name="*_i" type="int" indexed="true" stored="true"/>
  <dynamicField name="*_is" type="ints" indexed="true" stored="true"/>
  <dynamicField name="*_l" type="long" indexed="true" stored="true"/>
  <dynamicField name="*_ls" type="longs" indexed="true" stored="true"/>
  <dynamicField name="*_f" type="float" indexed="true" stored="true"/>
  <dynamicField name="*_fs" type="floats" indexed="true" stored="true"/>
  <dynamicField name="*_d" type="double" indexed="true" stored="true"/>
  <dynamicField name="*_ds" type="doubles" indexed="true" stored="true"/>
  <dynamicField name="*_dt" type="date" indexed="true" stored="true"/>
  <dynamicField name="*_dts" type="dates" indexed="true" stored="true"/>
  <dynamicField name="*_b" type="boolean" indexed="true" stored="true"/>
  <dynamicField name="*_bs" type="booleans" indexed="true" stored="true"/>
  <dynamicField name="*_p" type="location" indexed="true" stored="true"/>
  
  <!-- Text fields (most common for flattened data) -->
  <dynamicField name="*_t" type="text_general" indexed="true" stored="true"/>
  <dynamicField name="*_txt" type="text_general" indexed="true" stored="true" multiValued="true"/>
  
  <!-- String fields (for exact matches) -->
  <dynamicField name="*_s" type="string" indexed="true" stored="true"/>
  <dynamicField name="*_ss" type="strings" indexed="true" stored="true"/>
  
  <!-- Core Profile Fields -->
  <field name="id" type="string" indexed="true" stored="true" required="true"/>
  <field name="full_name" type="text_general" indexed="true" stored="true"/>
  <field name="first_name" type="text_general" indexed="true" stored="true"/>
  <field name="middle_name" type="text_general" indexed="true" stored="true"/>
  <field name="last_name" type="text_general" indexed="true" stored="true"/>
  <field name="gender" type="string" indexed="true" stored="true"/>
  <field name="birth_year" type="int" indexed="true" stored="true"/>
  <field name="birth_date" type="date" indexed="true" stored="true"/>
  
  <!-- Contact Information -->
  <field name="linkedin_url" type="string" indexed="true" stored="true"/>
  <field name="github_url" type="string" indexed="true" stored="true"/>
  <field name="work_email" type="string" indexed="true" stored="true"/>
  <field name="mobile_phone" type="string" indexed="true" stored="true"/>
  <field name="phone_numbers" type="strings" indexed="true" stored="true"/>
  <field name="emails" type="strings" indexed="true" stored="true"/>
  
  <!-- Professional Information -->
  <field name="industry" type="text_general" indexed="true" stored="true"/>
  <field name="job_title" type="text_general" indexed="true" stored="true"/>
  <field name="job_title_role" type="string" indexed="true" stored="true"/>
  <field name="job_title_sub_role" type="string" indexed="true" stored="true"/>
  <field name="job_title_levels" type="strings" indexed="true" stored="true"/>
  <field name="job_company_name" type="text_general" indexed="true" stored="true"/>
  <field name="job_company_industry" type="text_general" indexed="true" stored="true"/>
  <field name="job_summary" type="text_general" indexed="true" stored="true"/>
  <field name="job_start_date" type="date" indexed="true" stored="true"/>
  <field name="job_last_updated" type="date" indexed="true" stored="true"/>
  
  <!-- Location Information -->
  <field name="location_name" type="text_general" indexed="true" stored="true"/>
  <field name="location_locality" type="text_general" indexed="true" stored="true"/>
  <field name="location_metro" type="text_general" indexed="true" stored="true"/>
  <field name="location_region" type="text_general" indexed="true" stored="true"/>
  <field name="location_country" type="text_general" indexed="true" stored="true"/>
  <field name="location_continent" type="text_general" indexed="true" stored="true"/>
  <field name="location_street_address" type="text_general" indexed="true" stored="true"/>
  <field name="location_address_line_2" type="text_general" indexed="true" stored="true"/>
  <field name="location_postal_code" type="string" indexed="true" stored="true"/>
  <field name="location_last_updated" type="date" indexed="true" stored="true"/>
  <field name="location_names" type="strings" indexed="true" stored="true"/>
  <field name="regions" type="strings" indexed="true" stored="true"/>
  <field name="countries" type="strings" indexed="true" stored="true"/>
  <field name="street_addresses" type="strings" indexed="true" stored="true"/>
  
  <!-- Job Company Location -->
  <field name="job_company_location_name" type="text_general" indexed="true" stored="true"/>
  <field name="job_company_location_locality" type="text_general" indexed="true" stored="true"/>
  <field name="job_company_location_metro" type="text_general" indexed="true" stored="true"/>
  <field name="job_company_location_region" type="text_general" indexed="true" stored="true"/>
  <field name="job_company_location_country" type="text_general" indexed="true" stored="true"/>
  <field name="job_company_location_continent" type="text_general" indexed="true" stored="true"/>
  <field name="job_company_location_street_address" type="text_general" indexed="true" stored="true"/>
  <field name="job_company_location_address_line_2" type="text_general" indexed="true" stored="true"/>
  <field name="job_company_location_postal_code" type="string" indexed="true" stored="true"/>
  <field name="job_company_location_geo" type="location" indexed="true" stored="true"/>
  
  <!-- Profile Summary and Skills -->
  <field name="summary" type="text_general" indexed="true" stored="true"/>
  <field name="skills" type="strings" indexed="true" stored="true"/>
  <field name="linkedin_connections" type="int" indexed="true" stored="true"/>
  <field name="inferred_salary" type="string" indexed="true" stored="true"/>
  <field name="inferred_years_experience" type="int" indexed="true" stored="true"/>
  
  <!-- Version Status -->
  <field name="version_status_status" type="string" indexed="true" stored="true"/>
  <field name="version_status_previous_version" type="string" indexed="true" stored="true"/>
  <field name="version_status_current_version" type="string" indexed="true" stored="true"/>
  
  <!-- Copy fields for better search -->
  <copyField source="full_name" dest="text"/>
  <copyField source="first_name" dest="text"/>
  <copyField source="last_name" dest="text"/>
  <copyField source="job_title" dest="text"/>
  <copyField source="job_company_name" dest="text"/>
  <copyField source="summary" dest="text"/>
  
  <!-- Default search field -->
  <field name="text" type="text_general" indexed="true" stored="false" multiValued="true"/>
  
  <!-- Default operator -->
  <solrQueryParser defaultOperator="OR"/>
</schema>`;

async function createSchemaFile() {
  try {
    console.log('📝 Creating schema file...');
    fs.writeFileSync(SCHEMA_FILE, SCHEMA_CONTENT);
    console.log(`✅ Schema file created: ${SCHEMA_FILE}`);
    return true;
  } catch (error) {
    console.error(`❌ Error creating schema file: ${error.message}`);
    return false;
  }
}

async function copySchemaToCore(coreName) {
  try {
    const corePath = `/opt/homebrew/var/lib/solr/${coreName}/conf/schema.xml`;
    const managedSchemaPath = `/opt/homebrew/var/lib/solr/${coreName}/conf/managed-schema.xml`;
    
    // Remove managed schema if it exists
    if (fs.existsSync(managedSchemaPath)) {
      fs.unlinkSync(managedSchemaPath);
      console.log(`   Removed managed schema for ${coreName}`);
    }
    
    // Copy our schema
    fs.copyFileSync(SCHEMA_FILE, corePath);
    console.log(`   ✅ Schema copied to ${coreName}`);
    return true;
  } catch (error) {
    console.error(`   ❌ Error copying schema to ${coreName}: ${error.message}`);
    return false;
  }
}

async function reloadCore(coreName) {
  try {
    const response = await axios.get(`${SOLR_BASE_URL}/admin/cores?action=RELOAD&core=${coreName}`);
    if (response.data.responseHeader.status === 0) {
      console.log(`   ✅ ${coreName} reloaded successfully`);
      return true;
    } else {
      console.error(`   ❌ Error reloading ${coreName}:`, response.data);
      return false;
    }
  } catch (error) {
    console.error(`   ❌ Error reloading ${coreName}: ${error.message}`);
    return false;
  }
}

async function verifySchema(coreName) {
  try {
    const response = await axios.get(`${SOLR_BASE_URL}/${coreName}/schema/fields`);
    const fields = response.data.fields;
    const fullNameField = fields.find(f => f.name === 'full_name');
    const skillsField = fields.find(f => f.name === 'skills');
    
    if (fullNameField && skillsField) {
      console.log(`   ✅ ${coreName} schema verified (${fields.length} fields)`);
      return true;
    } else {
      console.error(`   ❌ Schema verification failed for ${coreName}`);
      return false;
    }
  } catch (error) {
    console.error(`   ❌ Error verifying schema for ${coreName}: ${error.message}`);
    return false;
  }
}

async function deploySchemaToAllCores() {
  console.log('🚀 Deploying schema to all cores...');
  
  const results = [];
  
  for (const coreName of CORE_NAMES) {
    console.log(`\n📦 Processing ${coreName}...`);
    
    const copyResult = await copySchemaToCore(coreName);
    if (!copyResult) {
      results.push({ coreName, success: false, step: 'copy' });
      continue;
    }
    
    const reloadResult = await reloadCore(coreName);
    if (!reloadResult) {
      results.push({ coreName, success: false, step: 'reload' });
      continue;
    }
    
    // Small delay between reloads
    await new Promise(resolve => setTimeout(resolve, 1000));
    
    const verifyResult = await verifySchema(coreName);
    results.push({ 
      coreName, 
      success: verifyResult, 
      step: verifyResult ? 'complete' : 'verification' 
    });
  }
  
  return results;
}

async function createAndDeploySchema() {
  console.log('🔧 Starting schema creation and deployment...');
  console.log(`📊 Target cores: ${CORE_NAMES.join(', ')}`);
  console.log('=' .repeat(60));
  
  try {
    // Step 1: Create schema file
    const schemaCreated = await createSchemaFile();
    if (!schemaCreated) {
      throw new Error('Failed to create schema file');
    }
    
    // Step 2: Deploy to all cores
    const results = await deploySchemaToAllCores();
    
    // Step 3: Summary
    console.log('\n' + '=' .repeat(60));
    console.log('📋 Schema Deployment Summary:');
    
    const successful = results.filter(r => r.success).length;
    const failed = results.filter(r => !r.success).length;
    
    console.log(`✅ Successful: ${successful}/${CORE_NAMES.length}`);
    console.log(`❌ Failed: ${failed}/${CORE_NAMES.length}`);
    
    if (failed > 0) {
      console.log('\n❌ Failed cores:');
      results.filter(r => !r.success).forEach(r => {
        console.log(`   - ${r.coreName} (failed at: ${r.step})`);
      });
    }
    
    if (successful === CORE_NAMES.length) {
      console.log('\n🎉 Schema deployment completed successfully!');
      console.log('📊 All cores are ready for data import');
      console.log('🔍 Schema includes:');
      console.log('   - Core profile fields (name, contact, etc.)');
      console.log('   - Professional information (job, skills, etc.)');
      console.log('   - Location data with geo-spatial support');
      console.log('   - Experience and education (flattened)');
      console.log('   - Dynamic fields for additional data');
      console.log('   - Full-text search capabilities');
    }
    
    return successful === CORE_NAMES.length;
    
  } catch (error) {
    console.error('\n❌ Schema deployment failed:', error.message);
    return false;
  }
}

// Run the schema creation and deployment
if (require.main === module) {
  createAndDeploySchema()
    .then((success) => {
      process.exit(success ? 0 : 1);
    })
    .catch((error) => {
      console.error('❌ Script failed:', error);
      process.exit(1);
    });
}

module.exports = { 
  createAndDeploySchema, 
  createSchemaFile, 
  deploySchemaToAllCores,
  SCHEMA_CONTENT 
};
