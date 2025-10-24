import {
  capitalize,
  getAllDataTypes,
  indexStructureDefinitionBundle,
  isResourceTypeSchema,
} from '@medplum/core';
import type { InternalSchemaElement, InternalTypeSchema } from '@medplum/core';
import { readJson } from '@medplum/definitions';
import type { ElementDefinitionType } from '@medplum/fhirtypes';
import { resolve } from 'path';
import { Project, Scope } from 'ts-morph';
import { getValueSetValues } from './valuesets';

export async function main(): Promise<void> {
  console.log('Generating FHIR Resource Builders with AST...');

  // Index FHIR definitions
  indexStructureDefinitionBundle(readJson('fhir/r4/profiles-types.json'));
  indexStructureDefinitionBundle(readJson('fhir/r4/profiles-resources.json'));
  indexStructureDefinitionBundle(readJson('fhir/r4/profiles-medplum.json'));

  // Create ts-morph project
  const project = new Project({
    manipulationSettings: {
      insertSpaceAfterOpeningAndBeforeClosingNonemptyBraces: true,
    },
  });

  const outDir = resolve(__dirname, '../dist');

  // Generate base class
  console.log('Generating BaseResourceBuilder...');
  generateBaseResourceBuilder(project, outDir);

  // Collect all resource types
  const resourceTypes: InternalTypeSchema[] = [];
  for (const type of Object.values(getAllDataTypes())) {
    if (isResourceTypeSchema(type)) {
      resourceTypes.push(type);
    }
  }

  console.log(`Found ${resourceTypes.length} resource types`);

  // Generate builders for each resource
  for (const type of resourceTypes) {
    generateBuilderClass(project, type, outDir);
    generateBuilderTest(project, type, outDir);
  }

  // Generate index file
  console.log('Generating index file...');
  generateIndex(project, resourceTypes, outDir);

  // Save all files
  console.log('Saving files...');
  await project.save();

  console.log('✓ Builder generation complete!');
}

function generateBaseResourceBuilder(project: Project, outDir: string): void {
  const sourceFile = project.createSourceFile(
    `${outDir}/BaseResourceBuilder.ts`,
    '',
    { overwrite: true }
  );

  // Add header comment
  sourceFile.insertText(0, `/*
 * This is a generated file
 * Do not edit manually.
 */

`);

  // Add imports
  sourceFile.addImportDeclaration({
    moduleSpecifier: '@medplum/fhirtypes',
    namedImports: ['Resource', 'Meta', 'Extension'],
  });

  // Add base class
  const baseClass = sourceFile.addClass({
    name: 'BaseResourceBuilder',
    typeParameters: [
      { name: 'T', constraint: 'BaseResourceBuilder<T, R>' },
      { name: 'R', constraint: 'Resource' },
    ],
    isExported: true,
    isAbstract: true,
    docs: [
      {
        description: 'Base class for all FHIR resource builders',
        tags: [
          { tagName: 'template', text: 'T - The concrete builder class (for method chaining)' },
          { tagName: 'template', text: 'R - The FHIR resource type being built' },
        ],
      },
    ],
  });

  // Add protected resource property
  baseClass.addProperty({
    name: 'resource',
    type: 'Partial<R>',
    scope: Scope.Protected,
  });

  // Add constructor
  baseClass.addConstructor({
    parameters: [{ name: 'resourceType', type: 'string' }],
    statements: 'this.resource = { resourceType } as Partial<R>;',
  });

  // Add setId method
  baseClass.addMethod({
    name: 'setId',
    parameters: [{ name: 'id', type: 'string' }],
    returnType: 'T',
    statements: `this.resource.id = id;
return this as unknown as T;`,
    docs: [{ description: 'Set the logical id of the resource' }],
  });

  // Add setMeta method
  baseClass.addMethod({
    name: 'setMeta',
    parameters: [{ name: 'meta', type: 'Meta' }],
    returnType: 'T',
    statements: `this.resource.meta = meta;
return this as unknown as T;`,
    docs: [{ description: 'Set the metadata about the resource' }],
  });

  // Add addExtension method
  baseClass.addMethod({
    name: 'addExtension',
    parameters: [
      { name: 'url', type: 'string' },
      { name: 'value', type: 'Partial<Extension>' },
    ],
    returnType: 'T',
    statements: `if (!(this.resource as any).extension) {
  (this.resource as any).extension = [];
}
(this.resource as any).extension.push({ url, ...value } as Extension);
return this as unknown as T;`,
    docs: [
      {
        description: 'Add an extension to the resource',
        tags: [
          { tagName: 'param', text: 'url - The extension URL' },
          { tagName: 'param', text: 'value - The extension value (e.g., { valueString: "test" })' },
        ],
      },
    ],
  });

  // Add validate method
  baseClass.addMethod({
    name: 'validate',
    scope: Scope.Protected,
    returnType: 'void',
    statements: `const errors: string[] = [];
this.validateFields(errors);

if (errors.length > 0) {
  throw new Error(
    \`Validation failed for \${this.resource.resourceType}:\\n\${errors.join('\\n')}\`
  );
}`,
    docs: [
      {
        description: 'Validate the resource before building',
        tags: [{ tagName: 'throws', text: 'Error if validation fails' }],
      },
    ],
  });

  // Add abstract validateFields method
  baseClass.addMethod({
    name: 'validateFields',
    scope: Scope.Protected,
    isAbstract: true,
    parameters: [{ name: 'errors', type: 'string[]' }],
    returnType: 'void',
    docs: [
      {
        description: 'Validate resource-specific fields. Subclasses override this to add field validation',
        tags: [{ tagName: 'param', text: 'errors - Array to collect validation errors' }],
      },
    ],
  });

  // Add abstract build method
  baseClass.addMethod({
    name: 'build',
    isAbstract: true,
    returnType: 'R',
    docs: [
      {
        description: 'Build and return the completed resource',
        tags: [{ tagName: 'throws', text: 'Error if validation fails' }],
      },
    ],
  });
}

function generateBuilderClass(project: Project, type: InternalTypeSchema, outDir: string): void {
  const typeName = type.name;
  const builderName = `${typeName}Builder`;

  const sourceFile = project.createSourceFile(
    `${outDir}/${builderName}.ts`,
    '',
    { overwrite: true }
  );

  // Add header
  sourceFile.insertText(0, `/*
 * This is a generated file
 * Do not edit manually.
 */

`);

  // Collect imports
  const imports = new Set<string>();
  imports.add(typeName);

  for (const element of Object.values(type.elements)) {
    if (element.max === 0) continue;
    collectImportsForElement(element, imports, type.name);
  }

  // Add imports
  const importList = Array.from(imports).sort();
  sourceFile.addImportDeclaration({
    moduleSpecifier: '@medplum/fhirtypes',
    namedImports: importList,
  });

  sourceFile.addImportDeclaration({
    moduleSpecifier: './BaseResourceBuilder',
    namedImports: ['BaseResourceBuilder'],
  });

  // Add builder class
  const builderClass = sourceFile.addClass({
    name: builderName,
    extends: `BaseResourceBuilder<${builderName}, ${typeName}>`,
    isExported: true,
    docs: [
      {
        description: `Builder for ${typeName} resources${type.description ? `\n${type.description}` : ''}`,
        tags: [{ tagName: 'see', text: `https://hl7.org/fhir/R4/${typeName.toLowerCase()}.html` }],
      },
    ],
  });

  // Add constructor
  builderClass.addConstructor({
    statements: `super('${typeName}');`,
  });

  // Collect all methods to add
  const methods: any[] = [];

  // Add setter methods for each field
  for (const [path, element] of Object.entries(type.elements)) {
    if (element.max === 0) continue;
    const fieldName = path.split('.').pop() as string;

    // Skip base class fields
    if (['resourceType', 'id', 'meta', 'extension'].includes(fieldName)) {
      continue;
    }

    // Skip choice types - they end with [x] and don't correspond to actual properties
    if (fieldName.endsWith('[x]')) {
      continue;
    }

    const fieldMethods = getFieldSetterMethods(builderName, fieldName, element, path, typeName);
    methods.push(...fieldMethods);
  }

  // Add validateFields method
  methods.push(getValidateFieldsMethod(type));

  // Add build method
  methods.push({
    name: 'build',
    returnType: typeName,
    statements: `this.validate();
return this.resource as ${typeName};`,
    docs: [
      {
        description: `Build and return the ${typeName} resource`,
        tags: [{ tagName: 'throws', text: 'Error if validation fails' }],
      },
    ],
  });

  // Add all methods at once
  builderClass.addMethods(methods);
}

function getFieldSetterMethods(
  builderName: string,
  fieldName: string,
  element: InternalSchemaElement,
  path: string,
  typeName: string
): any[] {
  const methods: any[] = [];
  const isArray = element.max > 1;
  const typeStr = getTypeScriptType(element, path, typeName);
  const paramName = isReservedWord(fieldName) ? `_${fieldName}` : fieldName;

  // Setter method
  methods.push({
    name: `set${capitalize(fieldName)}`,
    parameters: [{ name: paramName, type: typeStr }],
    returnType: builderName,
    statements: `this.resource.${fieldName} = ${paramName} as any;
return this;`,
    docs: [
      {
        description: `Set ${fieldName}${element.description ? `\n${element.description}` : ''}`,
        tags: [
          { tagName: 'param', text: `${paramName} - Cardinality: ${element.min}..${element.max === Number.MAX_SAFE_INTEGER ? '*' : element.max}` },
        ],
      },
    ],
  });

  // Add method for arrays
  if (isArray) {
    const singularType = typeStr.endsWith('[]') ? typeStr.slice(0, -2) : typeStr;
    const singularName = fieldName.replace(/s$/, '');

    methods.push({
      name: `add${capitalize(singularName)}`,
      parameters: [{ name: 'item', type: singularType }],
      returnType: builderName,
      statements: `if (!this.resource.${fieldName}) {
  this.resource.${fieldName} = [] as any;
}
(this.resource.${fieldName} as any).push(item);
return this;`,
      docs: [{ description: `Add a single ${fieldName} item` }],
    });
  }

  return methods;
}

function getValidateFieldsMethod(type: InternalTypeSchema): any {
  const statements: string[] = [];
  let hasRequiredFields = false;

  for (const [path, element] of Object.entries(type.elements)) {
    const fieldName = path.split('.').pop() as string;
    if (fieldName === 'resourceType') continue;

    // Skip choice types - they have [x] suffix and can't be validated this way
    if (fieldName.endsWith('[x]')) {
      continue;
    }

    if (element.min > 0 && element.max !== 0) {
      hasRequiredFields = true;
      statements.push(`if (!(this.resource as any).${fieldName}) {
  errors.push('${fieldName} is required');
}`);
    }
  }

  if (!hasRequiredFields) {
    statements.push('// No required fields to validate');
  }

  return {
    name: 'validateFields',
    scope: Scope.Protected,
    parameters: [{ name: 'errors', type: 'string[]' }],
    returnType: 'void',
    statements: statements.join('\n'),
    docs: [
      {
        description: 'Validate resource fields',
        tags: [{ tagName: 'param', text: 'errors - Array to collect validation errors' }],
      },
    ],
  };
}

function generateBuilderTest(project: Project, type: InternalTypeSchema, outDir: string): void {
  const typeName = type.name;
  const builderName = `${typeName}Builder`;

  const sourceFile = project.createSourceFile(
    `${outDir}/${builderName}.test.ts`,
    '',
    { overwrite: true }
  );

  // Add header
  sourceFile.insertText(0, `/*
 * This is a generated file
 * Do not edit manually.
 */

`);

  sourceFile.addImportDeclaration({
    moduleSpecifier: `./${builderName}`,
    namedImports: [builderName],
  });

  // Add test suite
  sourceFile.addStatements(`
describe('${builderName}', () => {
  it('should build a minimal resource', () => {
    const resource = new ${builderName}().build();
    expect(resource.resourceType).toBe('${typeName}');
  });

  it('should set id', () => {
    const resource = new ${builderName}()
      .setId('test-123')
      .build();
    expect(resource.id).toBe('test-123');
  });

  it('should support extensions', () => {
    const resource = new ${builderName}()
      .addExtension('http://example.com/test', { valueString: 'test' })
      .build();
    expect((resource as any).extension).toHaveLength(1);
    expect((resource as any).extension?.[0].url).toBe('http://example.com/test');
  });
});
`);
}

function generateIndex(project: Project, resourceTypes: InternalTypeSchema[], outDir: string): void {
  const sourceFile = project.createSourceFile(
    `${outDir}/index.ts`,
    '',
    { overwrite: true }
  );

  // Add header
  sourceFile.insertText(0, `/*
 * This is a generated file
 * Do not edit manually.
 */

`);

  sourceFile.addExportDeclaration({ moduleSpecifier: './BaseResourceBuilder' });

  for (const type of resourceTypes.sort((a, b) => a.name.localeCompare(b.name))) {
    sourceFile.addExportDeclaration({ moduleSpecifier: `./${type.name}Builder` });
  }
}

// Helper functions
function collectImportsForElement(element: InternalSchemaElement, imports: Set<string>, typeName: string): void {
  for (const typeObj of element.type || []) {
    const code = typeObj.code as string;

    if (isPrimitiveType(code)) continue;

    imports.add(code);

    // If it's a Reference with targetProfile, add those types too
    if (code === 'Reference' && typeObj.targetProfile) {
      for (const profile of typeObj.targetProfile) {
        const targetType = profile.split('/').pop();
        if (targetType) {
          imports.add(targetType);
        }
      }
    }
  }

  // Check for ResourceType in value set bindings
  if (element.binding?.valueSet) {
    const bindingUrl = element.binding.valueSet;
    if (bindingUrl.startsWith('http://hl7.org/fhir/ValueSet/resource-types')) {
      imports.add('ResourceType');
    }
  }
}

function isPrimitiveType(code: string): boolean {
  const primitives = [
    'base64Binary', 'boolean', 'canonical', 'code', 'date', 'dateTime',
    'decimal', 'id', 'instant', 'integer', 'markdown', 'oid', 'positiveInt',
    'string', 'time', 'unsignedInt', 'uri', 'url', 'uuid', 'xhtml',
  ];
  return primitives.includes(code);
}

function isReservedWord(name: string): boolean {
  const reserved = ['class', 'import', 'export', 'default', 'const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while', 'do', 'switch', 'case', 'break', 'continue', 'try', 'catch', 'finally', 'throw', 'new', 'delete', 'typeof', 'instanceof', 'void', 'this', 'super', 'with', 'yield', 'await', 'async'];
  return reserved.includes(name);
}

function getTypeScriptType(element: InternalSchemaElement, path: string, typeName: string): string {
  const typeObj = element.type?.[0] as ElementDefinitionType;
  if (!typeObj) return 'any';

  let baseType = getSimpleTypeScriptType(typeObj.code as string);

  // Handle value set bindings for code/string types - use actual enums!
  if ((baseType === 'string' || typeObj.code === 'code') && element.binding?.valueSet) {
    const bindingUrl = element.binding.valueSet;

    // Skip certain large/unbounded value sets
    if (bindingUrl === 'http://hl7.org/fhir/ValueSet/all-types|4.0.1' ||
        bindingUrl === 'http://hl7.org/fhir/ValueSet/defined-types|4.0.1' ||
        bindingUrl === 'http://hl7.org/fhir/ValueSet/defined-types' ||
        bindingUrl === 'http://hl7.org/fhir/ValueSet/languages') {
      baseType = 'string';
    } else if (bindingUrl.startsWith('http://hl7.org/fhir/ValueSet/resource-types')) {
      baseType = 'ResourceType';
    } else {
      const values = getValueSetValues(bindingUrl);
      if (values && values.length > 0 && values.length < 100) {
        // Generate string literal union type
        baseType = values.map(v => `'${v}'`).join(' | ');
      }
    }
  }

  // Handle Reference types with targetProfile
  if (typeObj.code === 'Reference' && typeObj.targetProfile && typeObj.targetProfile.length > 0) {
    const targets = typeObj.targetProfile.map(profile => profile.split('/').pop()).join(' | ');
    baseType = `Reference<${targets}>`;
  }

  if (element.max > 1) {
    return `${baseType}[]`;
  }

  return baseType;
}

function getSimpleTypeScriptType(code: string): string {
  switch (code) {
    case 'base64Binary':
    case 'canonical':
    case 'code':
    case 'id':
    case 'markdown':
    case 'oid':
    case 'string':
    case 'uri':
    case 'url':
    case 'uuid':
    case 'xhtml':
    case 'date':
    case 'dateTime':
    case 'instant':
    case 'time':
      return 'string';
    case 'boolean':
      return 'boolean';
    case 'decimal':
    case 'integer':
    case 'positiveInt':
    case 'unsignedInt':
      return 'number';
    default:
      return code;
  }
}

if (require.main === module) {
  main().catch(console.error);
}
