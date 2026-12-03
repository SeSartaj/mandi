import { Image as ExpoImage, type ImageProps } from "expo-image";
import { styled } from "nativewind";

const StyledImage = styled(ExpoImage, {
  className: "style",
});
function Image(props: ImageProps) {
  return <StyledImage {...props} />;
}

export default Image;
