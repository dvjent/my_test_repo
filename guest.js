import {createHmac} from 'node:crypto';

// Display names are labels. Only a viewer-specific key can identify a repeat.
const qualities='Happy Clever Sunny Blue Quiet Gentle Lucky Cozy Bright Swift Calm Silver Wild Cool Golden Green Brave Curious Merry Coral Bold Misty Kind Jade Amber Ruby Violet Royal Starry Snowy Arctic Cosmic'.split(' ');
const animals='Panda Fox Owl Koala Tiger Dolphin Otter Robin Finch Whale Falcon Cat Lion Rabbit Raven Seal Bunny Wolf Bear Sparrow Lynx Frog Gecko Turtle Zebra Puffin Penguin Deer Eagle Parrot Badger Mouse'.split(' ');
function derive(user,label){
  return createHmac('sha256',user).update(label).digest();
}
export function guestName(user){
  const bytes=derive(user,'guest-name-v1');
  return qualities[bytes[0]%qualities.length]+animals[bytes[1]%animals.length]+(bytes.readUInt16BE(2)%1000);
}
export function contactKey(viewer,user){
  return derive(viewer,'contact-v1:'+user).toString('hex').slice(0,32);
}
