const { Component } = require("./component");

class Button extends Component {
  static kind = "Button";
  text(val) { return this._setProp("text", val); }
}

class Text extends Component {
  static kind = "Text";
  text(val) { return this._setProp("text", val); }
}

class Container extends Component {
  static kind = "Container";
}

class Input extends Component {
  static kind = "Input";
  placeholder(val) { return this._setProp("placeholder", val); }
  value(val) { return this._setProp("value", val); }
}

const BUILTIN_COMPONENTS = [Button, Text, Container, Input];

module.exports = { Button, Text, Container, Input, BUILTIN_COMPONENTS };