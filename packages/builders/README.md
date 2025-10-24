# @medplum/builders

Type-safe builder classes for FHIR R4 resources.

## Installation

```bash
npm install @medplum/builders
```

## Usage

```typescript
import { PatientBuilder } from '@medplum/builders';

// Build a Patient resource
const patient = new PatientBuilder()
  .setId('patient-123')
  .setActive(true)
  .addIdentifier({
    system: 'http://example.com/mrn',
    value: 'MRN123456'
  })
  .build();
```

## Features

- **Type-safe**: All builder methods are fully typed with FHIR R4 types
- **Enum validation**: Status fields use actual FHIR value set enums instead of generic strings
- **Required field validation**: Builders validate required fields at build time
- **Tree-shakable**: Import only the builders you need
- **Extensible**: Extend builders with custom functionality

## Examples

### Build a ValueSet with enum types

```typescript
import { ValueSetBuilder } from '@medplum/builders';

const valueSet = new ValueSetBuilder()
  .setId('my-valueset')
  .setStatus('active')  // Type-checked: 'active' | 'draft' | 'retired' | 'unknown'
  .setName('MyValueSet')
  .setTitle('My Value Set')
  .setDescription('Example value set')
  .build();
```

### Add extensions

```typescript
import { PatientBuilder } from '@medplum/builders';

const patient = new PatientBuilder()
  .setId('patient-123')
  .addExtension('http://example.com/custom', { valueString: 'custom value' })
  .build();
```

### Validation

Builders validate required fields at build time:

```typescript
import { ValueSetBuilder } from '@medplum/builders';

try {
  new ValueSetBuilder().build();  // Error: status is required
} catch (error) {
  console.error(error.message);
}
```

### Extend builders

```typescript
import { PatientBuilder } from '@medplum/builders';
import type { Patient } from '@medplum/fhirtypes';

class CustomPatientBuilder extends PatientBuilder {
  setMRN(mrn: string): this {
    return this.addIdentifier({
      system: 'http://example.com/mrn',
      value: mrn
    });
  }
}

const patient = new CustomPatientBuilder()
  .setId('patient-123')
  .setMRN('MRN123456')
  .build();
```

## Development

This package includes a code generator that creates builders from FHIR structure definitions.

### Generate builders

```bash
npm run generate
```

This reads FHIR structure definitions from `@medplum/definitions` and generates:
- `dist/BaseResourceBuilder.ts` - Abstract base class
- `dist/*Builder.ts` - Builder for each FHIR resource (163 total)
- `dist/*Builder.test.ts` - Tests for each builder
- `dist/index.ts` - Tree-shakable exports

### Build

```bash
npm run build
```

### Test

```bash
npm test
```

## Architecture

### AST-based generation

The generator uses `ts-morph` to generate TypeScript code via AST manipulation, ensuring:
- Proper TypeScript syntax
- Correct type annotations
- Automatic formatting

### Value set resolution

The generator resolves FHIR value set bindings to TypeScript union types:

```typescript
// Instead of:
setStatus(status: string): AccountBuilder

// Generates:
setStatus(status: 'active' | 'inactive' | 'entered-in-error' | 'on-hold' | 'unknown'): AccountBuilder
```

### Choice type handling

FHIR choice types (fields ending in `[x]`) are polymorphic and don't map to a single property, so they are skipped during generation. These fields can still be set using the underlying resource object if needed.

## License

Apache-2.0
