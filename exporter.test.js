import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeEcBangla, normalizeForSearch } from './decoder.js';
import { extractMetadata, parseVotersFromPageLines } from './parser.js';
import { buildApkJsonBundle, formatWardNo, groupFilesIntoVillages, slugifyVillageName } from './exporter.js';
import { createZipBytes } from './zip.js';

test('APK JSON exporter generates exact hoglabunia-union-voter schema and valid ZIP', () => {
  assert.equal(slugifyVillageName('হোগলাবুনিয়া'), 'hoglabunia');
  assert.equal(formatWardNo('4'), '০৪');

  const maleLines = [
    'জেলা: বাগেরহাট উপজেলা: মোড়লগঞ্জ ইউনিয়ন: হোগলাবুনিয়া ডাকঘর: ছোট বাদুরা ভোটার এলাকার কোড: ০৯৮০ ভোটার এলাকার নাম: হোগলাবুনিয়া',
    'ওয়ার্ড নম্বর (ইউনিয়ন): ০৪',
    'ভোটার তালিকা - (পুরুষ)',
    '০০০১. নাম: মোঃ বাহাদুর বেপারী',
    'ভোটার নং: ০১০৯৮০১২১৯৯০',
    'পিতা: মোঃ আকবর বেপারী',
    'মাতা: সালেহা বেগম',
    'পেশা: ব্যবসা, জন্ম তারিখ: ০১/০১/১৯৭৩',
    'ঠিকানা: হোগলাবুনিয়া, মোড়লগঞ্জ, বাগেরহাট',
    '০০০২. মাইগ্রেট হয়েছে'
  ];

  const femaleLines = [
    'জেলা: বাগেরহাট উপজেলা: মোড়লগঞ্জ ইউনিয়ন: হোগলাবুনিয়া ডাকঘর: ছোট বাদুরা ভোটার এলাকার কোড: ০৯৮০ ভোটার এলাকার নাম: হোগলাবুনিয়া',
    'ওয়ার্ড নম্বর (ইউনিয়ন): ০৪',
    'ভোটার তালিকা - (মহিলা)',
    '০০০১. নাম: অঞ্জু রানী',
    'ভোটার নং: ০১০৯৮০৭৮১৭০৭',
    'স্বামী: চন্দ্র কান্ত মাঝী',
    'মাতা: শুশীলা',
    'পেশা: গৃহিনী, জন্ম তারিখ: ১০/০২/১৯৭২',
    'ঠিকানা: ৫৭০, হোগলাবুনিয়া, মোড়লগঞ্জ, বাগেরহাট ৬৭ রেজিস্টেশন অফিসার',
    // Real EC edge case: two distinct voters on consecutive serials sharing the same printed voterId
    '০০০২. নাম: কারিমা',
    'ভোটার নং: ০১০৯৮০০০০৪৩৩',
    'পিতা: আঃ রহিম',
    'মাতা: আমেনা বেগম',
    'পেশা: গৃহিনী, জন্ম তারিখ: ০১/০১/১৯৯০',
    'ঠিকানা: হোগলাবুনিয়া, মোড়লগঞ্জ, বাগেরহাট',
    '০০০৩. নাম: সাবিনা ইয়াসমিন',
    'ভোটার নং: ০১০৯৮০০০০৪৩৩',
    'পিতা: মোঃ করিম',
    'মাতা: রিজিয়া বেগম',
    'পেশা: গৃহিনী, জন্ম তারিখ: ০৫/০৫/১৯৯৪',
    'ঠিকানা: হোগলাবুনিয়া, মোড়লগঞ্জ, বাগেরহাট'
  ];

  const maleMeta = extractMetadata([maleLines], 'hoglabunia_male.pdf');
  const femaleMeta = extractMetadata([femaleLines], 'hoglabunia_female.pdf');

  const parsedFiles = [
    {
      fileId: 'f1',
      fileName: 'hoglabunia_male.pdf',
      meta: maleMeta,
      voters: parseVotersFromPageLines(maleLines, 2, maleMeta, 'f1')
    },
    {
      fileId: 'f2',
      fileName: 'hoglabunia_female.pdf',
      meta: femaleMeta,
      voters: parseVotersFromPageLines(femaleLines, 2, femaleMeta, 'f2')
    }
  ];

  const villages = groupFilesIntoVillages(parsedFiles);
  assert.equal(villages.length, 1);
  assert.equal(villages[0].folder, 'hoglabunia');
  villages[0].pollingCenter = '৭৮নং হোগলাবুনিয়া বড়বাদুরা সরকারি প্রাথমিক বিদ্যালয়';

  const bundle = buildApkJsonBundle(villages, parsedFiles, { includeMigrated: true });
  assert.deepEqual(JSON.parse(bundle.files['villages/villages.json']), ['hoglabunia']);
  assert.deepEqual(JSON.parse(bundle.files['villages/hoglabunia/info.json']), {
    name: 'হোগলাবুনিয়া',
    wardNo: '০৪',
    pollingCenter: '৭৮নং হোগলাবুনিয়া বড়বাদুরা সরকারি প্রাথমিক বিদ্যালয়'
  });

  const males = JSON.parse(bundle.files['villages/hoglabunia/male.json']);
  assert.equal(males.length, 2);
  assert.equal(males[0].voterId, '০১০৯৮০১২১৯৯০');
  assert.equal(males[0].villageName, 'হোগলাবুনিয়া');
  assert.equal(males[0].wardNo, '০৪');
  assert.equal(males[1]._isMigrated, true);

  const females = JSON.parse(bundle.files['villages/hoglabunia/female.json']);
  assert.equal(females.length, 3);
  assert.equal(females[0].gender, 'মহিলা');
  assert.equal(females[0].address, '৫৭০, হোগলাবুনিয়া, মোড়লগঞ্জ, বাগেরহাট');
  assert.equal(females[1].name, 'কারিমা');
  assert.equal(females[2].name, 'সাবিনা ইয়াসমিন');

  assert.equal(bundle.villages[0].stats.activeMaleCount, 1);
  assert.equal(bundle.villages[0].stats.activeFemaleCount, 3);
  assert.equal(bundle.villages[0].stats.migratedCount, 1);
  assert.equal(bundle.villages[0].stats.activeTotalCount, 4);

  const zipBytes = createZipBytes(bundle.files);
  assert.equal(zipBytes[0], 0x50);
  assert.equal(zipBytes[1], 0x4b);
});

test('Decoder & parser handle EC nukta glyphs (0x00B5/0x00C2), khanda-ta (0x0088), and migrated detection', () => {
  // 0x00C2 -> য়, 0x00B5 -> ড়, 0x0088 -> ৎ
  const decodedMigrated = decodeEcBangla('০০১১. মাইে\u00E5ট হ\u09C7\u00C2েছ', true);
  assert.equal(decodedMigrated, '০০১১. মাইগ্রেট হয়েছে');

  const decodedMosammat = decodeEcBangla('েমাসা\u0147\u0088 িরিজ\u00C2া', true);
  assert.equal(decodedMosammat, 'মোসাম্মৎ রিজিয়া');

  // Search normalization unifies decomposed য়/ড় with precomposed য়/ড়
  assert.equal(normalizeForSearch('গুয়াবাড়িয়া'), normalizeForSearch('গুয়াবাড়িয়া'));
  assert.equal(normalizeForSearch('মোসাম্মত্‍'), normalizeForSearch('মোসাম্মৎ'));

  const parsed = parseVotersFromPageLines([decodedMigrated], 1, { fileName: 'test.pdf', gender: 'পুরুষ' }, 't1');
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].isMigrated, true);
  assert.equal(parsed[0].serial, '০০১১');
});
