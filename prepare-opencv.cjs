// Adapt the pinned Emscripten bindings for browsers that forbid dynamic JS.
const fs = require('node:fs')
const crypto = require('node:crypto')
const manifest = require('./asset-manifest.json')
const asset = manifest.assets.find(entry => entry.path === 'vision/generated/opencv.mjs')
const path = 'dist/' + asset.path
const hash = data => crypto.createHash('sha256').update(data).digest('hex')
const source = fs.readFileSync(path, 'utf8')
if (hash(source) !== asset.sha256) throw Error('Unexpected OpenCV version')

function createJsInvoker(types, isMethod, returns) {
  const stack = usesDestructorStack(types)
  return function (name, fail, invoke, target, cleanup, convertResult, convertThis, ...converters) {
    return function (...args) {
      const destructors = stack ? [] : null
      const values = []
      if (isMethod) values.push(convertThis(destructors, this))
      for (let i = 0; i < types.length - 2; i++) {
        values.push(converters[i](destructors, args[i]))
      }
      const result = invoke(target, ...values)
      if (stack) cleanup(destructors)
      else {
        for (let i = 0; i < values.length; i++) {
          const destroy = types[i + (isMethod ? 1 : 2)].destructorFunction
          if (destroy) destroy(values[i])
        }
      }
      if (returns) return convertResult(result)
    }
  }
}

function createEmvalInvoker(argCount, argTypesPtr, kind) {
  const [result, ...types] = emval_lookupTypes(argCount, argTypesPtr)
  const read = types.map(type => type.readValueFromPointer.bind(type))
  return emval_addMethodCaller((handle, method, destructors, pointer) => {
    const args = read.map((get, index) => get(pointer + index * 8))
    const value = kind === 3 ? null : Emval.toValue(handle)
    let output
    switch (kind) {
      case 0: output = value(...args); break
      case 1: output = value[getStringOrSymbol(method)](...args); break
      case 2: output = new value(...args); break
      case 3: output = args[0]; break
      default: throw Error('Unknown OpenCV invocation')
    }
    if (!result.isVoid) return emval_returnValue(result.toWireType.bind(result), destructors, output)
  })
}

const patched = source
  .replace(/function createJsInvoker\(.*?(?=function craftInvokerFunction)/s, () => createJsInvoker.toString())
  .replace(/var __emval_create_invoker=.*?(?=var __emval_get_property)/s, () => 'var __emval_create_invoker=' + createEmvalInvoker.toString() + ';')
if (/new Function\(/.test(patched)) throw Error('Dynamic OpenCV bindings remain')
fs.writeFileSync(path, patched)
manifest.totalBytes -= asset.bytes
asset.bytes = Buffer.byteLength(patched)
asset.sha256 = hash(patched)
manifest.totalBytes += asset.bytes
fs.writeFileSync('dist/asset-manifest.json', JSON.stringify(manifest))
