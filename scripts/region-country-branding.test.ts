import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const region=readFileSync('src/components/RegionSwitcher.tsx','utf8');
const select=readFileSync('src/components/AppSelect.tsx','utf8');
assert.ok(region.includes('<AppSelect') && !region.includes('<select'));
assert.ok(region.includes('searchPlaceholder="Search countries"') && region.includes('emptyText="No countries found."'));
assert.ok(region.includes("setCountry(value);setCity('')"));
assert.ok(select.includes('searchPlaceholder') && select.includes('emptyText') && select.includes('bg-surface/95'));
console.log('Branded country selector checks passed');
