# Both areas of the executable write and read back files whose paths run past the 260 characters
# of MAX_PATH, with nothing set up on the machine for that: no manifest, no registry setting.

set(work "${CMAKE_CURRENT_BINARY_DIR}/long-paths")
file(REMOVE_RECURSE "${work}")

# A folder whose own path is longer than MAX_PATH, wherever the build tree is.
set(deep "${work}")
foreach(level RANGE 1 8)
  string(APPEND deep "/folder-${level}-of-a-long-path-past-max-path")
endforeach()
file(MAKE_DIRECTORY "${deep}")
string(LENGTH "${deep}" deep_length)
if(deep_length LESS 300)
  message(FATAL_ERROR "the long folder is only ${deep_length} characters: ${deep}")
endif()

# The fixtures, written where the paths are short.
execute_process(COMMAND "${FONT_FIXTURE}" "${work}" RESULT_VARIABLE exit ERROR_VARIABLE error)
if(NOT exit EQUAL 0)
  message(FATAL_ERROR "font fixtures could not be written: ${error}")
endif()
set(sources "")
foreach(name IN ITEMS copy.edds lz4.edds dxt1.edds odd.edds overflow.edds source.png source.tga source.jpg
    source.tiff gpu.tga flat.tga source.dds)
  list(APPEND sources "${work}/${name}")
endforeach()
execute_process(COMMAND "${FIXTURE}" ${sources} RESULT_VARIABLE exit ERROR_VARIABLE error)
if(NOT exit EQUAL 0)
  message(FATAL_ERROR "texture fixtures could not be written: ${error}")
endif()

# A font, its atlas and its recipe published into the long folder, then rebuilt from that recipe.
set(font "${deep}/SDF_Long32.fnt")
execute_process(
  COMMAND "${CLI}" font generate --machine --protocol 1 --input "${work}/fixture-gpos.ttf"
    --output "${font}" --resource-name Long/SDF_Long32.fnt --characters "${work}/fixture.charset.txt"
  RESULT_VARIABLE exit OUTPUT_VARIABLE output ERROR_VARIABLE error)
if(NOT exit EQUAL 0 OR NOT EXISTS "${font}" OR NOT EXISTS "${deep}/SDF_Long32.edds" OR NOT EXISTS "${font}.meta")
  message(FATAL_ERROR "a font past MAX_PATH was not made (${exit}): ${output}${error}")
endif()
execute_process(
  COMMAND "${CLI}" font generate --machine --protocol 1 --meta "${font}.meta"
  RESULT_VARIABLE exit OUTPUT_VARIABLE output ERROR_VARIABLE error)
if(NOT exit EQUAL 0)
  message(FATAL_ERROR "a font past MAX_PATH was not rebuilt from its recipe (${exit}): ${output}${error}")
endif()
execute_process(
  COMMAND "${CLI}" font inspect --machine --protocol 1 --input "${font}"
  RESULT_VARIABLE exit OUTPUT_VARIABLE output ERROR_VARIABLE error)
if(NOT exit EQUAL 0)
  message(FATAL_ERROR "a font past MAX_PATH could not be inspected (${exit}): ${output}${error}")
endif()

# A texture converted into the long folder, then converted again over itself.
set(texture "${deep}/Long_co.edds")
foreach(pass IN ITEMS first second)
  execute_process(
    COMMAND "${CLI}" edds convert --machine --protocol 1 --input "${work}/source.png" --output "${texture}"
    RESULT_VARIABLE exit OUTPUT_VARIABLE output ERROR_VARIABLE error)
  if(NOT exit EQUAL 0 OR NOT EXISTS "${texture}")
    message(FATAL_ERROR "the ${pass} texture past MAX_PATH was not converted (${exit}): ${output}${error}")
  endif()
endforeach()

# Nothing of the publishes is left behind.
file(GLOB left "${deep}/*.tmp")
if(left)
  message(FATAL_ERROR "publishing past MAX_PATH left temporaries: ${left}")
endif()

file(REMOVE_RECURSE "${work}")
